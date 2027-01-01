package io.github.ksan260307.ada;

import android.app.AlarmManager;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.job.JobInfo;
import android.app.job.JobScheduler;
import android.content.BroadcastReceiver;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.os.Build;
import android.provider.Settings;
import android.widget.Toast;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Calendar;

/** 予告と定期通信の時刻を待つ。アプリが閉じていても、スマホを再起動しても続く */
public class Clock extends BroadcastReceiver {
  static final String BELL = "bell", BRIEF = "brief", ALARMS = "alarms.json", PLAN = "plan.json", INBOX = "inbox.json", AGAIN = "again.json";
  private static final String RING = "ada.RING", CALL = "ada.CALL", SNOOZE = "ada.SNOOZE";
  private static final long WAIT = 600000;
  private static final int SLOTS = 3, JOB = 7;
  private static final Object LOCK = new Object();

  @Override public void onReceive(Context c, Intent i) {
    String what = i.getAction();
    if (RING.equals(what)) ring(c);
    else if (CALL.equals(what)) { plan(c); call(c); }
    else if (SNOOZE.equals(what)) snooze(c, i.getStringExtra("id"), i.getStringExtra("x"));
    else { ring(c); plan(c); }                                          // 再起動、時刻合わせ、アプリの更新のあと
  }

  // ───────── 予告 ─────────
  /** 画面から、いま有効な予告の全部を受け取る */
  static void alarms(Context c, String json) {
    synchronized (LOCK) {
      JSONArray all = array(json), again = array(Box.read(c, AGAIN));     // 通知で「再通知」を押した分は、画面が受け取るまで落とさない
      for (int n = 0; n < again.length(); n++) if (again.optJSONObject(n).optLong("at") > System.currentTimeMillis()) all.put(again.optJSONObject(n));
      json = all.toString();
      if (json.equals(Box.read(c, ALARMS))) return;
      Box.write(c, ALARMS, json);
      next(c);
    }
  }
  /** 通知の「10分後に再通知」。画面を開かずに、予告を立て直す */
  private static void snooze(Context c, String from, String x) {
    if (from == null || x == null) return;
    long t = System.currentTimeMillis();
    synchronized (LOCK) {
      JSONArray again = array(Box.read(c, AGAIN)), all = array(Box.read(c, ALARMS));
      try {
        JSONObject k = new JSONObject().put("id", Long.toString(t, 36) + "-again").put("from", from).put("x", x).put("t", t).put("at", t + WAIT);
        again.put(k); all.put(k);
      } catch (JSONException e) { return; }
      Box.write(c, AGAIN, again.toString());
      Box.write(c, ALARMS, all.toString());
      next(c);
    }
    notes(c).cancel(BELL, from.hashCode());
    Toast.makeText(c, "A.D.A：10分後に再通知します。", Toast.LENGTH_SHORT).show();
  }
  /** 立て直した予告を、画面に渡す */
  static String snoozed(Context c) {
    synchronized (LOCK) {
      String s = array(Box.read(c, AGAIN)).toString();
      if (!s.equals("[]")) Box.write(c, AGAIN, "[]");
      return s;
    }
  }
  /** 時刻の来たものを知らせ、残りのうち、いちばん早いものを待つ */
  private static void ring(Context c) {
    synchronized (LOCK) {
      JSONArray all = array(Box.read(c, ALARMS)), rest = new JSONArray();
      long now = System.currentTimeMillis();
      for (int n = 0; n < all.length(); n++) {
        JSONObject k = all.optJSONObject(n);
        if (k == null) continue;
        if (k.optLong("at") > now + 500) { rest.put(k); continue; }
        if (!MainActivity.front) {
          Intent i = new Intent(c, Clock.class).setAction(SNOOZE).putExtra("id", k.optString("id")).putExtra("x", k.optString("x"));
          notify(c, BELL, k.optString("id").hashCode(), "予告", k.optString("x"), k.optLong("at"),
              PendingIntent.getBroadcast(c, k.optString("id").hashCode(), i, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT));
        }
      }
      if (rest.length() != all.length()) Box.write(c, ALARMS, rest.toString());
      next(c);
    }
  }
  private static void next(Context c) {
    JSONArray all = array(Box.read(c, ALARMS));
    long first = Long.MAX_VALUE;
    for (int n = 0; n < all.length(); n++) { JSONObject k = all.optJSONObject(n); if (k != null) first = Math.min(first, k.optLong("at", Long.MAX_VALUE)); }
    PendingIntent p = mine(c, RING, 0);
    if (first == Long.MAX_VALUE) manager(c).cancel(p); else set(c, first, p);
  }

  // ───────── 定期通信 ─────────
  /** 画面から、時刻と、その時に Claude へ渡す文を受け取る。閉じているあいだは画面を動かせないので、先に預かっておく */
  static void plan(Context c, String json) {
    JSONObject old = object(Box.read(c, PLAN));
    if (json.equals(old.toString())) return;
    Box.write(c, PLAN, json);
    if (!object(json).optJSONArray("times").toString().equals(String.valueOf(old.optJSONArray("times")))) plan(c);
  }
  private static void plan(Context c) {
    JSONArray times = object(Box.read(c, PLAN)).optJSONArray("times");
    for (int n = 0; n < SLOTS; n++) {
      PendingIntent p = mine(c, CALL, n + 1);
      String t = times == null ? "" : times.optString(n, "");
      if (!t.matches("\\d\\d:\\d\\d")) { manager(c).cancel(p); continue; }
      Calendar d = Calendar.getInstance();
      d.set(Calendar.HOUR_OF_DAY, Integer.parseInt(t.substring(0, 2)));
      d.set(Calendar.MINUTE, Integer.parseInt(t.substring(3)));
      d.set(Calendar.SECOND, 0);
      d.set(Calendar.MILLISECOND, 0);
      if (d.getTimeInMillis() <= System.currentTimeMillis() + 1000) d.add(Calendar.DAY_OF_MONTH, 1);
      set(c, d.getTimeInMillis(), p);
    }
  }
  private static void call(Context c) {
    JobInfo.Builder b = new JobInfo.Builder(JOB, new ComponentName(c, Brief.class));
    if (Build.VERSION.SDK_INT >= 31) b.setExpedited(true); else b.setOverrideDeadline(60000);
    ((JobScheduler) c.getSystemService(Context.JOB_SCHEDULER_SERVICE)).schedule(b.build());
  }
  /** 閉じているあいだに届いた言葉をためておく。画面が開いたときに take で受け取る */
  static void keep(Context c, String text, long t) {
    synchronized (LOCK) {
      JSONArray a = array(Box.read(c, INBOX));
      try { a.put(new JSONObject().put("id", "tx-" + Long.toString(t, 36)).put("x", text).put("t", t)); } catch (JSONException e) { return; }
      Box.write(c, INBOX, a.toString());
    }
  }
  static String take(Context c) {
    synchronized (LOCK) {
      String s = array(Box.read(c, INBOX)).toString();
      if (!s.equals("[]")) Box.write(c, INBOX, "[]");
      return s;
    }
  }
  /** きょうの残りの予告の数。Claude につながらないときの報告に使う */
  static int today(Context c) {
    JSONArray all = array(Box.read(c, ALARMS));
    Calendar d = Calendar.getInstance();
    long now = d.getTimeInMillis();
    d.set(Calendar.HOUR_OF_DAY, 24); d.set(Calendar.MINUTE, 0); d.set(Calendar.SECOND, 0);
    int n = 0;
    for (int i = 0; i < all.length(); i++) { long at = all.optJSONObject(i) == null ? 0 : all.optJSONObject(i).optLong("at"); if (at > now && at < d.getTimeInMillis()) n++; }
    return n;
  }

  // ───────── 通知 ─────────
  static boolean allowed(Context c) { return notes(c).areNotificationsEnabled(); }
  static void notify(Context c, String channel, int id, String title, String text, long when) { notify(c, channel, id, title, text, when, null); }
  private static void notify(Context c, String channel, int id, String title, String text, long when, PendingIntent again) {
    NotificationManager m = notes(c);
    NotificationChannel h = new NotificationChannel(channel, channel.equals(BELL) ? "予告" : "定期通信", channel.equals(BELL) ? NotificationManager.IMPORTANCE_HIGH : NotificationManager.IMPORTANCE_DEFAULT);
    if (channel.equals(BELL)) {
      h.enableVibration(true);
      h.setVibrationPattern(new long[]{0, 180, 120, 180, 120, 360});
      h.setSound(Settings.System.DEFAULT_NOTIFICATION_URI, new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_NOTIFICATION_EVENT).build());
    }
    m.createNotificationChannel(h);
    PendingIntent open = PendingIntent.getActivity(c, 0, new Intent(c, MainActivity.class), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    Notification.Builder b = new Notification.Builder(c, channel).setSmallIcon(R.drawable.bell).setColor(0xFF00B8C4).setContentTitle("A.D.A　" + title).setContentText(text)
        .setStyle(new Notification.BigTextStyle().bigText(text)).setWhen(when).setShowWhen(true).setContentIntent(open).setAutoCancel(true)
        .setCategory(channel.equals(BELL) ? Notification.CATEGORY_REMINDER : Notification.CATEGORY_MESSAGE).setVisibility(Notification.VISIBILITY_PRIVATE);
    if (again != null) b.addAction(new Notification.Action.Builder(null, "10分後に再通知", again).build());
    m.notify(channel, id, b.build());
  }
  private static NotificationManager notes(Context c) { return (NotificationManager) c.getSystemService(Context.NOTIFICATION_SERVICE); }
  static void clear(Context c) { notes(c).cancelAll(); }

  // ───────── 道具 ─────────
  private static AlarmManager manager(Context c) { return (AlarmManager) c.getSystemService(Context.ALARM_SERVICE); }
  private static PendingIntent mine(Context c, String what, int slot) {
    return PendingIntent.getBroadcast(c, slot, new Intent(c, Clock.class).setAction(what), PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
  }
  private static void set(Context c, long at, PendingIntent p) {
    AlarmManager m = manager(c);
    if (Build.VERSION.SDK_INT >= 31 && !m.canScheduleExactAlarms()) m.setAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, p);   // 数分ずれることがある
    else m.setExactAndAllowWhileIdle(AlarmManager.RTC_WAKEUP, at, p);
  }
  static JSONArray array(String s) { try { return new JSONArray(s); } catch (JSONException e) { return new JSONArray(); } }
  static JSONObject object(String s) { try { return new JSONObject(s); } catch (JSONException e) { return new JSONObject(); } }
}
