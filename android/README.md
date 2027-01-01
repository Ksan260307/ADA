# Android アプリ

画面は、ひとつ上の `web` と同じものを入れます。Android 側（`app/src`）は、通信、暗号、通知、声、保存を受け持ちます。Gradle もライブラリーも使いません。

| ファイル | 中身 |
| --- | --- |
| `MainActivity.java` | 画面と、画面からの頼みの受け口 |
| `Brain.java` | 応答のもとを選ぶ（PC が先、だめなら API） |
| `Pc.java` | PC の A.D.A との暗号のやりとり |
| `Api.java` | Claude の API とのやりとり |
| `Clock.java`・`Brief.java` | 予告（再通知も）と定期通信の通知 |
| `Speech.java` | 聞き取りと、スマホに入っている声での読み上げ（専用の声は `web/voice`） |
| `Box.java`・`Status.java` | 保存と暗号、端末の状態 |

## 作る

JDK 17 以上と、Android SDK の build-tools と platforms が要ります。場所は `JAVA_HOME` と `ANDROID_HOME` で教えます。

```powershell
python android/build_apk.py
```

`android/out/ada-2.3.apk` ができます。署名の鍵はこのリポジトリに入っていません。はじめて作るときだけ `--new-key` を付けると、リポジトリの外（`APK_KEYS` で変えられます）に作ります。鍵をなくすと、入れてあるアプリを新しい版にできなくなります。

`--api http://10.0.2.2:5400` を付けると、Claude の代わりに、にせの相手へつなぐ試験用のアプリ（`-test.apk`）ができます。配らないでください。

Android 8 以上で動きます。iOS 版はありません。
