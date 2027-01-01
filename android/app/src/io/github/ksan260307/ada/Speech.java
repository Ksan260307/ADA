package io.github.ksan260307.ada;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.os.Bundle;
import android.speech.RecognitionListener;
import android.speech.RecognizerIntent;
import android.speech.SpeechRecognizer;
import android.speech.tts.TextToSpeech;
import android.speech.tts.UtteranceProgressListener;
import android.speech.tts.Voice;

import org.json.JSONArray;

import java.util.ArrayList;
import java.util.Collections;
import java.util.List;
import java.util.Locale;
import java.util.Set;

/** 声。読み上げはスマホの「テキスト読み上げ」、聞き取りはスマホの音声認識を使う。どれも画面の係（UI スレッド）から呼ぶ */
final class Speech implements RecognitionListener {
  interface Out { void tell(String ev, Object... pairs); }
  static final int MIC = 3;

  private final Activity home;
  private final Out out;
  private TextToSpeech mouth;
  private boolean ready;
  private final List<Runnable> waiting = new ArrayList<Runnable>();
  private SpeechRecognizer ear;
  private String heard = "";
  private int count;

  Speech(Activity home, Out out) {
    this.home = home;
    this.out = out;
    mouth = new TextToSpeech(home.getApplicationContext(), new TextToSpeech.OnInitListener() {
      public void onInit(final int status) { Speech.this.home.runOnUiThread(new Runnable() { public void run() { begin(status); } }); }
    });
  }
  private void begin(int status) {
    if (mouth == null) return;
    ready = status == TextToSpeech.SUCCESS && mouth.setLanguage(Locale.JAPAN) >= TextToSpeech.LANG_AVAILABLE;
    mouth.setOnUtteranceProgressListener(new UtteranceProgressListener() {
      @Override public void onStart(String id) { }
      @Override public void onDone(String id) { said(id); }
      @Override public void onError(String id) { said(id); }
      @Override public void onStop(String id, boolean cut) { }
    });
    for (Runnable r : waiting) r.run();
    waiting.clear();
    out.tell("config");
  }
  private void said(String id) { out.tell("said", "turn", id.substring(0, id.indexOf('/'))); }

  // ───────── 読み上げ ─────────
  void say(final String turn, final String text, final float rate, final float pitch, final String name) {
    if (mouth == null) return;
    if (!ready) {
      if (waiting.size() < 20) waiting.add(new Runnable() { public void run() { if (ready) say(turn, text, rate, pitch, name); else out.tell("said", "turn", turn); } });
      return;
    }
    Voice v = find(name);
    if (v != null) mouth.setVoice(v); else mouth.setLanguage(Locale.JAPAN);
    mouth.setSpeechRate(rate);
    mouth.setPitch(pitch);
    if (mouth.speak(text, TextToSpeech.QUEUE_ADD, null, turn + "/" + count++) != TextToSpeech.SUCCESS) out.tell("said", "turn", turn);
  }
  void hush() { waiting.clear(); if (mouth != null) mouth.stop(); }
  private List<Voice> voices() {
    List<Voice> r = new ArrayList<Voice>();
    try {
      Set<Voice> all = ready ? mouth.getVoices() : null;
      if (all != null) for (Voice v : all) if (v.getLocale().getLanguage().equals("ja") && !v.getFeatures().contains(TextToSpeech.Engine.KEY_FEATURE_NOT_INSTALLED)) r.add(v);
    } catch (RuntimeException e) { /* 声の一覧を出せない読み上げもある */ }
    Collections.sort(r, new java.util.Comparator<Voice>() { public int compare(Voice a, Voice b) { int n = (a.isNetworkConnectionRequired() ? 1 : 0) - (b.isNetworkConnectionRequired() ? 1 : 0); return n != 0 ? n : a.getName().compareTo(b.getName()); } });
    return r;
  }
  private Voice find(String name) { for (Voice v : voices()) if (v.getName().equals(name)) return v; return null; }
  String list() {
    JSONArray a = new JSONArray();
    int n = 0;
    for (Voice v : voices()) a.put(new JSONArray().put(v.getName()).put("声 " + ++n + (v.isNetworkConnectionRequired() ? "（通信が要る）" : "")));
    if (a.length() == 0 && ready) a.put(new JSONArray().put("").put("標準の声"));
    return a.toString();
  }

  // ───────── 聞き取り ─────────
  static boolean can(Activity a) { return SpeechRecognizer.isRecognitionAvailable(a); }
  void listen() {
    if (!can(home)) { out.tell("deaf", "why", "none"); return; }
    if (home.checkSelfPermission(Manifest.permission.RECORD_AUDIO) != PackageManager.PERMISSION_GRANTED) { home.requestPermissions(new String[]{Manifest.permission.RECORD_AUDIO}, MIC); return; }
    drop();
    heard = "";
    ear = SpeechRecognizer.createSpeechRecognizer(home);
    ear.setRecognitionListener(this);
    ear.startListening(new Intent(RecognizerIntent.ACTION_RECOGNIZE_SPEECH).putExtra(RecognizerIntent.EXTRA_LANGUAGE_MODEL, RecognizerIntent.LANGUAGE_MODEL_FREE_FORM)
        .putExtra(RecognizerIntent.EXTRA_LANGUAGE, "ja-JP").putExtra(RecognizerIntent.EXTRA_PARTIAL_RESULTS, true).putExtra(RecognizerIntent.EXTRA_CALLING_PACKAGE, home.getPackageName()));
  }
  /** 許可をたずねているあいだは画面が止まるので、聞き取りは画面の側から始め直してもらう */
  void allowed(boolean yes) { out.tell("mic", "ok", yes); }
  void drop() { SpeechRecognizer e = ear; ear = null; if (e != null) { e.cancel(); e.destroy(); } }
  private static String first(Bundle b) { ArrayList<String> a = b == null ? null : b.getStringArrayList(SpeechRecognizer.RESULTS_RECOGNITION); return a == null || a.isEmpty() || a.get(0) == null ? "" : a.get(0); }

  @Override public void onPartialResults(Bundle b) { String s = first(b); if (ear != null && !s.isEmpty()) { heard = s; out.tell("hear", "text", s, "final", false); } }
  @Override public void onResults(Bundle b) { if (ear == null) return; String s = first(b); drop(); out.tell("hear", "text", s.isEmpty() ? heard : s, "final", true); }
  @Override public void onError(int code) {
    if (ear == null) return;
    drop();
    boolean net = code == SpeechRecognizer.ERROR_NETWORK || code == SpeechRecognizer.ERROR_NETWORK_TIMEOUT || code == SpeechRecognizer.ERROR_SERVER;
    if (!heard.isEmpty() && !net) out.tell("hear", "text", heard, "final", true);
    else out.tell("deaf", "why", code == SpeechRecognizer.ERROR_INSUFFICIENT_PERMISSIONS ? "denied" : net ? "net" : "quiet");
  }
  @Override public void onRmsChanged(float db) { if (ear != null) out.tell("level", "n", Math.max(0, Math.min(1, (db + 2) / 12))); }
  @Override public void onReadyForSpeech(Bundle b) { if (ear != null) out.tell("open"); }
  @Override public void onBeginningOfSpeech() { if (ear != null) out.tell("talk"); }
  @Override public void onBufferReceived(byte[] b) { }
  @Override public void onEndOfSpeech() { }
  @Override public void onEvent(int type, Bundle b) { }

  void close() { drop(); if (mouth != null) { mouth.stop(); mouth.shutdown(); mouth = null; } }
}
