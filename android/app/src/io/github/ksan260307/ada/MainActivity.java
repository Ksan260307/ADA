package io.github.ksan260307.ada;

import android.Manifest;
import android.app.Activity;
import android.content.ClipData;
import android.content.ClipboardManager;
import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.provider.Settings;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Set;
import java.util.HashSet;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.FutureTask;
import java.util.concurrent.TimeUnit;

/**
 * 画面は assets/www の HTML（PC 版と同じもの）。ここは WebView を 1 枚置き、保存・通信・声・通知の橋渡しをする。
 * 画面は外を読みに行けない（assets 以外の読み込みは全部断る）。通信は Pc.java と Api.java だけがする。
 */
public class MainActivity extends Activity implements Speech.Out {
  static final String HOST = "appassets.androidplatform.net", HOME = "https://" + HOST + "/index.html", STATE = "state.json";
  static final int NOTES = 4, MAX_SHARE = 8000;
  static final String[] FILES = {"index.html", "style.css", "icon.svg", "core.js", "mind.js", "sync.js", "link.js", "voice.js", "turn.js", "app.js",
    "voice/ada.js", "voice/yomi.js", "voice/koe.js", "voice/yomi.bin", "voice/tohoku-f01-neutral.htsvoice"};
  /** 画面が手前に出ているか。出ているあいだは、通知ではなく画面の中で知らせる */
  static volatile boolean front;
  private static MainActivity now;

  private WebView web;
  private Speech speech;
  private boolean ready;
  private final AudioFocusRequest quiet = new AudioFocusRequest.Builder(AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK)
      .setAudioAttributes(new AudioAttributes.Builder().setUsage(AudioAttributes.USAGE_ASSISTANT).setContentType(AudioAttributes.CONTENT_TYPE_SPEECH).build()).build();
  private final List<String[]> queue = new ArrayList<String[]>();
  private final Handler ui = new Handler(Looper.getMainLooper());
  private final ExecutorService line = Executors.newCachedThreadPool();
  private final Set<String> stopped = Collections.synchronizedSet(new HashSet<String>());

  @Override protected void onCreate(Bundle state) {
    super.onCreate(state);
    now = this;
    web = new WebView(this);
    web.setBackgroundColor(0xFF000D11);
    web.setVerticalScrollBarEnabled(false);
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setAllowFileAccess(false);
    s.setAllowContentAccess(false);
    s.setGeolocationEnabled(false);
    s.setMediaPlaybackRequiresUserGesture(false);                       // 起動音と通信音
    speech = new Speech(this, this);
    web.setWebViewClient(new Client());
    web.addJavascriptInterface(new Bridge(), "Native");
    setContentView(web);
    web.loadUrl(HOME);
    if (state == null) take(getIntent());
  }
  @Override protected void onNewIntent(Intent i) { super.onNewIntent(i); take(i); }
  /** ほかのアプリから「共有」で届いた文や、PC の案内ページの「アプリを開いてつなぐ」を画面へ渡す。つなぐかどうかは画面でたずねる */
  private void take(Intent i) {
    if (i == null || (i.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return;
    setIntent(new Intent(this, MainActivity.class));
    if (Intent.ACTION_VIEW.equals(i.getAction())) {
      Uri u = i.getData();
      if (u == null || !"ada".equals(u.getScheme()) || !u.isHierarchical()) return;
      String k = u.getQueryParameter("k"), at = u.getQueryParameter("at");
      if (good(k, at)) tell("pair", "k", k, "at", at);
    } else if (Intent.ACTION_SEND.equals(i.getAction())) {
      CharSequence t = null;
      try { t = i.getCharSequenceExtra(Intent.EXTRA_TEXT); } catch (RuntimeException e) { /* 読めない形は無視する */ }
      if (t != null) tell("shared", "text", t.length() > MAX_SHARE ? t.subSequence(0, MAX_SHARE).toString() : t.toString());
    }
  }
  private static boolean good(String k, String at) { return k != null && k.matches("[\\w-]{20,64}") && !Pc.places(at).isEmpty(); }

  @Override protected void onResume() { super.onResume(); front = true; Brain.fresh(); Clock.clear(this); web.onResume(); tell("resume"); }
  @Override protected void onPause() { front = false; speech.drop(); web.onPause(); super.onPause(); }
  @Override protected void onStop() { speech.hush(); super.onStop(); }
  @Override protected void onDestroy() {
    if (now == this) now = null;
    line.shutdownNow(); ui.removeCallbacksAndMessages(null); speech.close();
    web.removeJavascriptInterface("Native"); web.destroy();
    super.onDestroy();
  }
  @Override public void onBackPressed() {
    if (!ready) { finish(); return; }
    web.evaluateJavascript("App.back()", new ValueCallback<String>() { public void onReceiveValue(String v) { if (!"true".equals(v)) moveTaskToBack(true); } });
  }
  @Override public void onRequestPermissionsResult(int code, String[] names, int[] given) {
    boolean yes = given.length > 0 && given[0] == PackageManager.PERMISSION_GRANTED;
    if (code == Speech.MIC) speech.allowed(yes); else tell("config");
  }
  /** 手前に出ているあいだに定期通信が届いた */
  static void poke() { MainActivity m = now; if (m != null) m.tell("resume"); }

  /** 画面の App.native(ev, JSON) を呼ぶ。まだ開き終わっていなければためておく */
  @Override public void tell(String ev, Object... pairs) {
    JSONObject o = new JSONObject();
    try { for (int i = 0; i + 1 < pairs.length; i += 2) o.put((String) pairs[i], pairs[i + 1]); } catch (JSONException e) { return; }
    tell(ev, o);
  }
  private void tell(final String ev, final JSONObject o) {
    ui.post(new Runnable() { public void run() {
      String s = o.toString();
      if (!ready) { queue.add(new String[]{ev, s}); return; }
      web.evaluateJavascript("App.native(" + quote(ev) + "," + quote(s) + ")", null);
    } });
  }
  static String quote(String s) { return JSONObject.quote(s).replace("\u2028", "\\u2028").replace("\u2029", "\\u2029"); }
  private void answer(String id, String name, Object value) { tell("answer", "id", id, name, value); }
  private void fail(String id, String code, String message) { answer(id, "error", put(put(new JSONObject(), "code", code), "message", message)); }
  private static JSONObject put(JSONObject o, String name, Object v) { try { return o.put(name, v); } catch (JSONException e) { return o; } }

  private <T> T onUi(Callable<T> c, T or) {
    FutureTask<T> f = new FutureTask<T>(c);
    runOnUiThread(f);
    try { return f.get(4, TimeUnit.SECONDS); } catch (Exception e) { return or; }
  }

  // ───────── 画面から呼ぶ道具（window.Native） ─────────
  class Bridge {
    private final Context c = MainActivity.this;
    @JavascriptInterface public String load() { return Box.read(c, STATE); }
    @JavascriptInterface public boolean save(String s) { return Box.write(c, STATE, s); }
    @JavascriptInterface public String config() {
      JSONObject o = put(put(new JSONObject(), "pc", Brain.paired(c)), "api", Brain.keyed(c));
      try { put(o, "version", getPackageManager().getPackageInfo(getPackageName(), 0).versionName); } catch (PackageManager.NameNotFoundException e) { /* 出さない */ }
      return put(put(o, "mic", Speech.can(MainActivity.this)), "notify", Clock.allowed(c)).toString();
    }
    @JavascriptInterface public String device() { Status s = Status.of(c); return put(put(put(new JSONObject(), "battery", s.battery), "charging", s.charging), "net", s.net).toString(); }

    // 通信。返事は App.native('answer', { id, t | over | end | error }) で返す
    @JavascriptInterface public void think(final String id, final String ask) {
      line.execute(new Runnable() { public void run() {
        try {
          Brain.Answer a = Brain.think(c, new JSONObject(ask), new Brain.Sink() {
            public boolean part(JSONObject piece) { if (stopped.contains(id)) return false; tell("answer", put(piece, "id", id)); return true; }
          });
          if (stopped.contains(id)) fail(id, "cancelled", "やめました。"); else tell("answer", "id", id, "end", a.text, "via", a.via);
        } catch (Brain.Trouble e) { fail(id, e.code, e.getMessage()); } catch (JSONException e) { fail(id, "error", "読めない頼みです。"); } finally { stopped.remove(id); }
      } });
    }
    @JavascriptInterface public void stop(String id) { stopped.add(id); }
    @JavascriptInterface public void sync(final String id, final String body) {
      line.execute(new Runnable() { public void run() {
        try { answer(id, "end", Brain.pc(c, "sync", new JSONObject(body), null).getJSONObject("end")); }
        catch (Pc.Trouble e) { Brain.Trouble t = Brain.words(e); fail(id, t.code, t.getMessage()); } catch (Brain.Trouble e) { fail(id, e.code, e.getMessage()); } catch (JSONException e) { fail(id, "error", "PC の返事を読み取れませんでした。"); }
      } });
    }
    @JavascriptInterface public boolean pair(String k, String at) {
      if (!good(k, at) || !Box.secret(c, "pc", k)) return false;
      Brain.places(c, at);
      Brain.fresh();
      return true;
    }
    @JavascriptInterface public void places(String at) { Brain.places(c, at + "," + Box.prefs(c).getString("at", "")); }
    @JavascriptInterface public void unpair() { Box.prefs(c).edit().remove("pc").remove("at").apply(); }
    @JavascriptInterface public void setKey(final String id, final String key) {
      line.execute(new Runnable() { public void run() {
        try {
          if (!key.isEmpty() && !key.matches("[\\x21-\\x7e]{20,300}")) { fail(id, "badkey", "API キーの形が違います。"); return; }
          if (!key.isEmpty()) Api.check(key);
          if (Box.secret(c, "api", key)) answer(id, "end", true); else fail(id, "error", "スマホに保存できませんでした。");
        } catch (Api.Trouble e) { fail(id, e.code, e.getMessage()); }
      } });
    }

    // 声
    @JavascriptInterface public void say(final String turn, final String text, final double rate, final double pitch, final String name) { ui.post(new Runnable() { public void run() { speech.say(turn, text, (float) rate, (float) pitch, name); } }); }
    @JavascriptInterface public void hush() { ui.post(new Runnable() { public void run() { speech.hush(); } }); }
    @JavascriptInterface public String voices() { return onUi(new Callable<String>() { public String call() { return speech.list(); } }, "[]"); }
    @JavascriptInterface public void listen() { ui.post(new Runnable() { public void run() { speech.listen(); } }); }
    @JavascriptInterface public void unlisten() { ui.post(new Runnable() { public void run() { speech.drop(); } }); }

    /** 声で話しているあいだ、画面を消さず、ほかのアプリの音楽を小さくしてもらう */
    @JavascriptInterface public void awake(final boolean on) { ui.post(new Runnable() { public void run() {
      if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON); else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
      AudioManager a = (AudioManager) getSystemService(Context.AUDIO_SERVICE);
      if (on) a.requestAudioFocus(quiet); else a.abandonAudioFocusRequest(quiet);
    } }); }

    // 予告と定期通信
    @JavascriptInterface public void alarms(String json) { Clock.alarms(c, json); }
    @JavascriptInterface public void brief(String json) { Clock.plan(c, json); }
    @JavascriptInterface public String snoozed() { return Clock.snoozed(c); }
    @JavascriptInterface public String inbox() { return Clock.take(c); }
    @JavascriptInterface public void askNotify() {
      ui.post(new Runnable() { public void run() {
        if (Build.VERSION.SDK_INT >= 33 && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED && !Box.prefs(c).getBoolean("asked", false)) {
          Box.prefs(c).edit().putBoolean("asked", true).apply();
          requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, NOTES);
        } else if (!Clock.allowed(c)) startActivity(new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS).putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName()));
      } });
    }
    @JavascriptInterface public void copy(final String text) { ui.post(new Runnable() { public void run() { ((ClipboardManager) getSystemService(CLIPBOARD_SERVICE)).setPrimaryClip(ClipData.newPlainText("A.D.A", text)); } }); }
  }

  // ───────── assets だけを見せる ─────────
  class Client extends WebViewClient {
    @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) { return true; }
    @Override public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
      Uri u = r.getUrl();
      if ("https".equals(u.getScheme()) && HOST.equals(u.getHost())) {
        for (String f : FILES) {
          if (!("/" + f).equals(u.getPath())) continue;
          String type = f.endsWith(".js") ? "text/javascript" : f.endsWith(".css") ? "text/css" : f.endsWith(".svg") ? "image/svg+xml" : f.endsWith(".html") ? "text/html" : "application/octet-stream";
          try { return new WebResourceResponse(type, type.startsWith("application") ? null : "UTF-8", getAssets().open("www/" + f)); } catch (IOException e) { break; }
        }
      }
      return new WebResourceResponse("text/plain", "UTF-8", 403, "Blocked", Collections.<String, String>emptyMap(), new ByteArrayInputStream(new byte[0]));
    }
    @Override public void onPageFinished(WebView v, String url) {
      if (ready || !HOME.equals(url)) return;
      ready = true;
      List<String[]> q = new ArrayList<String[]>(queue);
      queue.clear();
      for (String[] m : q) web.evaluateJavascript("App.native(" + quote(m[0]) + "," + quote(m[1]) + ")", null);
    }
  }
}
