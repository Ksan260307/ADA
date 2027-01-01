package io.github.ksan260307.ada;

import android.app.job.JobParameters;
import android.app.job.JobService;

import org.json.JSONException;
import org.json.JSONObject;

import java.util.regex.Pattern;

/** 定期通信。アプリが閉じているあいだに Claude にひとことをもらい、通知に出す。つながらなければ、スマホで分かることだけを報告する */
public class Brief extends JobService {
  private static final int MOST = 300;

  @Override public boolean onStartJob(final JobParameters p) {
    new Thread(new Runnable() { public void run() { try { report(); } finally { jobFinished(p, false); } } }).start();
    return true;
  }
  @Override public boolean onStopJob(JobParameters p) { return false; }

  private void report() {
    long t = System.currentTimeMillis();
    Status s = Status.of(this);
    String text = "";
    JSONObject ask = Clock.object(Box.read(this, Clock.PLAN)).optJSONObject("ask");
    if (ask != null) {
      try {
        ask.put("now", ask.optString("now").replace("{{NOW}}", Status.now()).replace("{{DEVICE}}", s.text()));
        text = tidy(Brain.think(this, ask, new Brain.Sink() { public boolean part(JSONObject piece) { return true; } }).text);
      } catch (Brain.Trouble e) { /* 下の報告にする */ } catch (JSONException e) { /* 下の報告にする */ }
    }
    if (text.isEmpty()) {
      int n = Clock.today(this);
      text = "定時です。応答モジュールには接続できません。本日の残りの予告は" + (n == 0 ? "ありません。" : n + "件です。") + (s.battery >= 0 && s.battery <= 20 && !s.charging ? "端末の電力が" + s.battery + "%です。充電を推奨します。" : "");
    }
    Clock.keep(this, text, t);
    if (MainActivity.front) MainActivity.poke(); else Clock.notify(this, Clock.BRIEF, 1, "定期通信", text, t);
  }
  /** 合図の書式や、名乗りの部分を落とす。予告はここでは受け付けない */
  private static String tidy(String x) {
    x = Pattern.compile("\\[\\[.*?\\]\\]", Pattern.DOTALL).matcher(x).replaceAll("").replace("**", "").replaceFirst("^\\s*A\\.?D\\.?A\\.?\\s*[:：]\\s*", "").trim();
    return x.length() > MOST ? x.substring(0, MOST) + "…" : x;
  }
}
