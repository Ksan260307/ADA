package io.github.ksan260307.ada;

import android.content.Context;

import org.json.JSONException;
import org.json.JSONObject;

/** どこにたずねるかを決める。つないだ PC が先で、だめなら本人の API キー。画面からも、閉じているあいだの定期通信からも使う */
final class Brain {
  /** PC が応答しなかったら、このあいだは API から先にためす（毎回待たされないように） */
  private static final long SKIP = 45000;
  private static volatile long away;

  private Brain() { }

  interface Sink { boolean part(JSONObject piece); }
  static final class Trouble extends Exception {
    final String code;
    Trouble(String code, String message) { super(message); this.code = code; }
  }
  static final class Answer { String text = "", via = ""; }

  static boolean paired(Context c) { return !Box.prefs(c).getString("pc", "").isEmpty(); }
  static boolean keyed(Context c) { return !Box.prefs(c).getString("api", "").isEmpty(); }
  static void fresh() { away = 0; }

  static Answer think(Context c, JSONObject ask, final Sink sink) throws Trouble {
    boolean pc = paired(c), api = keyed(c);
    if (!pc && !api) throw new Trouble("none", "応答モジュールが未接続です。設定で、PC か API キーをつないでください。");
    boolean later = pc && api && System.currentTimeMillis() - away < SKIP;
    if (pc && !later) {
      try { return viaPc(c, ask, sink); } catch (Pc.Trouble e) {
        if (!api || e.kind.equals("broken")) throw words(e);
        away = System.currentTimeMillis();
      }
    }
    try {
      Answer a = new Answer();
      a.via = "api";
      a.text = Api.think(Box.secret(c, "api"), ask, new Api.Sink() { public boolean part(String t) { return sink.part(piece("t", t)); } });
      return a;
    } catch (Api.Trouble e) { throw new Trouble(e.code, e.getMessage()); }
  }

  private static Answer viaPc(Context c, JSONObject ask, final Sink sink) throws Pc.Trouble, Trouble {
    JSONObject end = pc(c, "think", ask, sink);
    Answer a = new Answer();
    a.via = "pc";
    a.text = end.optString("end");
    return a;
  }
  /** PC に 1 つ頼み、終わりの行を返す。途中の行は sink へ */
  static JSONObject pc(Context c, String what, JSONObject ask, final Sink sink) throws Pc.Trouble, Trouble {
    final JSONObject[] last = {null};
    try {
      String at = Box.prefs(c).getString("at", ""), word = Box.secret(c, "pc");
      if (word.isEmpty()) throw new Pc.Trouble("key");
      String place = Pc.ask(Pc.places(at), word, new JSONObject(ask.toString()).put("do", what).toString(), new Pc.Sink() {
        public boolean line(String s) {
          try { JSONObject o = new JSONObject(s); if (o.has("end") || o.has("error")) last[0] = o; else return sink == null || sink.part(o); } catch (JSONException e) { return false; }
          return true;
        }
      });
      if (!at.startsWith(place)) places(c, place + "," + at);            // 通じた番地を、次から先にためす
    } catch (JSONException e) { throw new Trouble("error", "読めない頼みです。"); }
    if (last[0] == null) throw new Trouble("cancelled", "やめました。");
    JSONObject bad = last[0].optJSONObject("error");
    if (bad != null) throw new Trouble(bad.optString("code"), bad.optString("message"));
    return last[0];
  }
  static void places(Context c, String at) {
    StringBuilder s = new StringBuilder();
    for (String p : Pc.places(at)) s.append(s.length() > 0 ? "," : "").append(p);
    if (paired(c)) Box.prefs(c).edit().putString("at", s.toString()).apply();
  }
  static Trouble words(Pc.Trouble e) {
    if (e.kind.equals("key")) return new Trouble("key", "PC とのつなぎが切れています。QR コードを読み取り直してください。");
    if (e.kind.equals("broken")) return new Trouble("broken", "PC との通信が途中で切れました。再送信してください。");
    return new Trouble("away", "PC の A.D.A が応答しません。PC が起きていて、A.D.A が動いているかを確かめてください。");
  }
  static JSONObject piece(String name, Object value) { try { return new JSONObject().put(name, value); } catch (JSONException e) { return new JSONObject(); } }
}
