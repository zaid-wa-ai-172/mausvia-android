package com.zenny.maus;

import android.app.Activity;
import android.graphics.Color;
import android.os.Bundle;
import android.view.View;
import android.view.ViewGroup;
import android.webkit.*;
import android.net.Uri;
import org.json.*;
import java.io.*;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.*;
import java.util.concurrent.ConcurrentHashMap;

public class MainActivity extends Activity {
  WebView web;
  final Map<String, HttpURLConnection> conns = new ConcurrentHashMap<>();

  @Override protected void onCreate(Bundle b) {
    super.onCreate(b);
    web = new WebView(this);
    web.setBackgroundColor(Color.parseColor("#121212"));
    web.setLayoutParams(new ViewGroup.LayoutParams(-1, -1));
    WebSettings s = web.getSettings();
    s.setJavaScriptEnabled(true);
    s.setDomStorageEnabled(true);
    s.setAllowFileAccess(true);
    s.setTextZoom(100);
    s.setMediaPlaybackRequiresUserGesture(true);
    web.setOverScrollMode(View.OVER_SCROLL_NEVER);
    web.addJavascriptInterface(new Bridge(), "Native");
    web.setWebViewClient(new WebViewClient() {
      @Override public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest r) {
        String u = r.getUrl().toString();
        if (u.startsWith("http")) {
          try { startActivity(new android.content.Intent(android.content.Intent.ACTION_VIEW, r.getUrl())); } catch (Exception e) {}
          return true;
        }
        return false;
      }
    });
    web.setWebChromeClient(new WebChromeClient() {
      @Override public boolean onShowFileChooser(WebView v, ValueCallback<Uri[]> cb, FileChooserParams p) {
        if (fileCb != null) fileCb.onReceiveValue(null);
        fileCb = cb;
        try {
          android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_GET_CONTENT);
          i.addCategory(android.content.Intent.CATEGORY_OPENABLE);
          i.setType("*/*");
          String[] acc = p.getAcceptTypes();
          if (acc != null && acc.length > 0 && acc[0] != null && acc[0].length() > 0) {
            ArrayList<String> mt = new ArrayList<>();
            for (String a : acc) for (String x : a.split(",")) { x = x.trim(); if (x.contains("/")) mt.add(x); }
            if (mt.size() == 1) i.setType(mt.get(0));
            else if (mt.size() > 1) i.putExtra(android.content.Intent.EXTRA_MIME_TYPES, mt.toArray(new String[0]));
          }
          startActivityForResult(android.content.Intent.createChooser(i, "Choose"), 77);
        } catch (Exception e) { fileCb = null; return false; }
        return true;
      }
    });
    setContentView(web);
    captureShare(getIntent());
    web.loadUrl("file:///android_asset/index.html");
  }

  String sharedJson = null;
  void captureShare(android.content.Intent i) {
    if (i == null) return;
    String a = i.getAction();
    if (!android.content.Intent.ACTION_SEND.equals(a) && !android.content.Intent.ACTION_SEND_MULTIPLE.equals(a)) return;
    try {
      JSONObject o = new JSONObject();
      String t = i.getStringExtra(android.content.Intent.EXTRA_TEXT);
      if (t != null) o.put("text", t.length() > 20000 ? t.substring(0, 20000) : t);
      ArrayList<Uri> us = new ArrayList<>();
      if (android.content.Intent.ACTION_SEND.equals(a)) { Uri u = (Uri) i.getParcelableExtra(android.content.Intent.EXTRA_STREAM); if (u != null) us.add(u); }
      else { ArrayList<Uri> l = i.getParcelableArrayListExtra(android.content.Intent.EXTRA_STREAM); if (l != null) us.addAll(l); }
      JSONArray imgs = new JSONArray();
      for (Uri u : us) {
        if (imgs.length() >= 4) break;
        try {
          String ty = getContentResolver().getType(u);
          if (ty == null || !ty.startsWith("image/")) continue;
          InputStream in = getContentResolver().openInputStream(u);
          ByteArrayOutputStream bo = new ByteArrayOutputStream(); byte[] buf = new byte[16384]; int n; int tot = 0;
          while ((n = in.read(buf)) > 0) { tot += n; if (tot > 15 * 1024 * 1024) break; bo.write(buf, 0, n); }
          in.close();
          if (tot > 15 * 1024 * 1024) continue;
          imgs.put("data:" + ty + ";base64," + android.util.Base64.encodeToString(bo.toByteArray(), android.util.Base64.NO_WRAP));
        } catch (Exception e) {}
      }
      o.put("images", imgs);
      sharedJson = o.toString();
    } catch (Exception e) {}
    setIntent(new android.content.Intent());
  }
  ValueCallback<Uri[]> fileCb;
  android.speech.SpeechRecognizer sr;
  android.speech.tts.TextToSpeech tts;
  boolean ttsReady = false;
  String sttLang = "";
  @Override protected void onActivityResult(int req, int res, android.content.Intent data) {
    if (req == 77) {
      if (fileCb != null) {
        Uri[] r = null;
        if (res == RESULT_OK && data != null) {
          if (data.getData() != null) r = new Uri[]{data.getData()};
          else if (data.getClipData() != null) { int n = data.getClipData().getItemCount(); r = new Uri[n]; for (int i = 0; i < n; i++) r[i] = data.getClipData().getItemAt(i).getUri(); }
        }
        fileCb.onReceiveValue(r); fileCb = null;
      }
      return;
    }
    super.onActivityResult(req, res, data);
  }
  @Override public void onRequestPermissionsResult(int req, String[] perms, int[] grants) {
    super.onRequestPermissionsResult(req, perms, grants);
    web.evaluateJavascript("window.__perm&&window.__perm()", null);
    if (req == 78) {
      if (grants.length > 0 && grants[0] == android.content.pm.PackageManager.PERMISSION_GRANTED) startListen();
      else js("window.__stt&&window.__stt('err','Microphone permission was denied. Allow it in app settings.')");
    }
  }
  void startListen() {
    runOnUiThread(() -> {
      try {
        if (!android.speech.SpeechRecognizer.isRecognitionAvailable(this)) { js("window.__stt&&window.__stt('err','No speech recognition service on this phone. Install or enable the Google app.')"); return; }
        if (sr != null) { try { sr.destroy(); } catch (Exception e) {} }
        sr = android.speech.SpeechRecognizer.createSpeechRecognizer(this);
        sr.setRecognitionListener(new android.speech.RecognitionListener() {
          public void onReadyForSpeech(Bundle b) { js("window.__stt&&window.__stt('ready','')"); }
          public void onBeginningOfSpeech() {}
          public void onRmsChanged(float v) {}
          public void onBufferReceived(byte[] b) {}
          public void onEndOfSpeech() {}
          public void onError(int e) { js("window.__stt&&window.__stt('err'," + JSONObject.quote(e == 7 ? "Didn't catch that. Try again." : e == 6 ? "No speech heard." : "Speech error " + e) + ")"); }
          public void onResults(Bundle b) { ArrayList<String> l = b.getStringArrayList(android.speech.SpeechRecognizer.RESULTS_RECOGNITION); js("window.__stt&&window.__stt('final'," + JSONObject.quote(l != null && l.size() > 0 ? l.get(0) : "") + ")"); }
          public void onPartialResults(Bundle b) { ArrayList<String> l = b.getStringArrayList(android.speech.SpeechRecognizer.RESULTS_RECOGNITION); if (l != null && l.size() > 0) js("window.__stt&&window.__stt('partial'," + JSONObject.quote(l.get(0)) + ")"); }
          public void onEvent(int t, Bundle b) {}
        });
        android.content.Intent i = new android.content.Intent(android.speech.RecognizerIntent.ACTION_RECOGNIZE_SPEECH);
        i.putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE_MODEL, android.speech.RecognizerIntent.LANGUAGE_MODEL_FREE_FORM);
        i.putExtra(android.speech.RecognizerIntent.EXTRA_PARTIAL_RESULTS, true);
        if (sttLang.length() > 0) i.putExtra(android.speech.RecognizerIntent.EXTRA_LANGUAGE, sttLang);
        sr.startListening(i);
      } catch (Exception e) { js("window.__stt&&window.__stt('err'," + JSONObject.quote(String.valueOf(e.getMessage())) + ")"); }
    });
  }
  void initTts(final Runnable then) {
    if (tts != null) { if (ttsReady && then != null) then.run(); return; }
    tts = new android.speech.tts.TextToSpeech(this, st -> { ttsReady = st == android.speech.tts.TextToSpeech.SUCCESS; if (ttsReady && then != null) runOnUiThread(then); else if (!ttsReady) tts = null; });
  }
  String saveImg(byte[] data, String name, String ct) throws IOException {
    String ext = ct.contains("png") ? "png" : ct.contains("webp") ? "webp" : "jpg";
    File dir = new File(getFilesDir(), "img"); dir.mkdirs();
    File f = new File(dir, name.replaceAll("[^A-Za-z0-9_-]", "") + "." + ext);
    FileOutputStream os = new FileOutputStream(f); os.write(data); os.close();
    return "file://" + f.getAbsolutePath();
  }
  static String[] findInline(Object o) throws org.json.JSONException {
    if (o instanceof JSONObject) {
      JSONObject j = (JSONObject) o;
      JSONObject inl = j.optJSONObject("inlineData"); if (inl == null) inl = j.optJSONObject("inline_data");
      if (inl != null && inl.has("data")) return new String[]{inl.optString("mimeType", inl.optString("mime_type", "image/png")), inl.getString("data")};
      Iterator<String> it = j.keys();
      while (it.hasNext()) { String[] r = findInline(j.get(it.next())); if (r != null) return r; }
    } else if (o instanceof JSONArray) {
      JSONArray a = (JSONArray) o;
      for (int i = 0; i < a.length(); i++) { String[] r = findInline(a.get(i)); if (r != null) return r; }
    }
    return null;
  }
  static void collectText(Object o, StringBuilder sb) throws org.json.JSONException {
    if (o instanceof JSONObject) {
      JSONObject j = (JSONObject) o;
      if (j.has("text") && j.opt("text") instanceof String && !j.optBoolean("thought", false)) sb.append(j.getString("text"));
      Iterator<String> it = j.keys();
      while (it.hasNext()) { Object v = j.get(it.next()); if (!(v instanceof String)) collectText(v, sb); }
    } else if (o instanceof JSONArray) {
      JSONArray a = (JSONArray) o;
      for (int i = 0; i < a.length(); i++) collectText(a.get(i), sb);
    }
  }
  void js(final String code) { runOnUiThread(() -> web.evaluateJavascript(code, null)); }

  class Bridge {
    @JavascriptInterface public void stream(final String id, final String url, final String headers, final String body) {
      new Thread(() -> {
        HttpURLConnection c = null;
        try {
          c = (HttpURLConnection) new URL(url).openConnection();
          conns.put(id, c);
          c.setRequestMethod("POST");
          c.setConnectTimeout(20000);
          c.setReadTimeout(90000);
          c.setDoOutput(true);
          JSONObject h = new JSONObject(headers);
          Iterator<String> it = h.keys();
          while (it.hasNext()) { String k = it.next(); c.setRequestProperty(k, h.getString(k)); }
          OutputStream os = c.getOutputStream();
          os.write(body.getBytes("UTF-8")); os.close();
          int code = c.getResponseCode();
          boolean ok = code < 400;
          BufferedReader r = new BufferedReader(new InputStreamReader(ok ? c.getInputStream() : c.getErrorStream(), "UTF-8"));
          if (!ok) {
            StringBuilder sb = new StringBuilder(); String l;
            while ((l = r.readLine()) != null) sb.append(l).append('\n');
            js("window.__nat(" + JSONObject.quote(id) + ",'err'," + JSONObject.quote(code + "\n" + sb) + ")");
          } else {
            String l;
            while ((l = r.readLine()) != null) {
              if (l.startsWith("data:")) js("window.__nat(" + JSONObject.quote(id) + ",'data'," + JSONObject.quote(l.substring(5).trim()) + ")");
            }
            js("window.__nat(" + JSONObject.quote(id) + ",'end','')");
          }
        } catch (Exception e) {
          if (conns.containsKey(id)) js("window.__nat(" + JSONObject.quote(id) + ",'err'," + JSONObject.quote("0\n" + e.getMessage()) + ")");
        } finally { conns.remove(id); if (c != null) c.disconnect(); }
      }).start();
    }
    @JavascriptInterface public void request(final String id, final String url, final String method, final String headers, final String body) {
      new Thread(() -> {
        HttpURLConnection c = null;
        try {
          c = (HttpURLConnection) new URL(url).openConnection();
          c.setRequestMethod(method);
          c.setConnectTimeout(20000); c.setReadTimeout(60000);
          JSONObject h = new JSONObject(headers);
          Iterator<String> it = h.keys();
          while (it.hasNext()) { String k = it.next(); c.setRequestProperty(k, h.getString(k)); }
          if (body != null && body.length() > 0) { c.setDoOutput(true); OutputStream os = c.getOutputStream(); os.write(body.getBytes("UTF-8")); os.close(); }
          int code = c.getResponseCode();
          InputStream is = code < 400 ? c.getInputStream() : c.getErrorStream();
          StringBuilder sb = new StringBuilder();
          if (is != null) { BufferedReader r = new BufferedReader(new InputStreamReader(is, "UTF-8")); char[] buf = new char[8192]; int n; while ((n = r.read(buf)) > 0) { sb.append(buf, 0, n); if (sb.length() > 2000000) break; } }
          JSONObject out = new JSONObject();
          out.put("status", code); out.put("body", sb.toString());
          JSONObject hh = new JSONObject();
          for (Map.Entry<String, List<String>> e : c.getHeaderFields().entrySet()) if (e.getKey() != null && !e.getValue().isEmpty()) hh.put(e.getKey().toLowerCase(), e.getValue().get(0));
          out.put("headers", hh);
          js("window.__nat(" + JSONObject.quote(id) + ",'resp'," + JSONObject.quote(out.toString()) + ")");
        } catch (Exception e) {
          js("window.__nat(" + JSONObject.quote(id) + ",'err'," + JSONObject.quote(String.valueOf(e.getMessage())) + ")");
        } finally { if (c != null) c.disconnect(); }
      }).start();
    }
    @JavascriptInterface public void setProactive(String json) {
      Proactive.prefs(MainActivity.this).edit().putString("cfg", json).apply();
      Proactive.schedule(MainActivity.this);
    }
    @JavascriptInterface public String takePending() {
      android.content.SharedPreferences p = Proactive.prefs(MainActivity.this);
      String v = p.getString("pending", "[]");
      p.edit().putString("pending", "[]").apply();
      ((android.app.NotificationManager) getSystemService(NOTIFICATION_SERVICE)).cancelAll();
      return v;
    }
    @JavascriptInterface public void testProactive() {
      Proactive.forceNext = true; new Thread(() -> Proactive.fire(MainActivity.this)).start();
    }
    @JavascriptInterface public boolean notifAllowed() {
      return ((android.app.NotificationManager) getSystemService(NOTIFICATION_SERVICE)).areNotificationsEnabled();
    }
    @JavascriptInterface public void askNotif() {
      runOnUiThread(() -> {
        if (android.os.Build.VERSION.SDK_INT >= 33) requestPermissions(new String[]{"android.permission.POST_NOTIFICATIONS"}, 7);
        else openAppSettings();
      });
    }
    @JavascriptInterface public boolean batteryExempt() {
      android.os.PowerManager pm = (android.os.PowerManager) getSystemService(POWER_SERVICE);
      return android.os.Build.VERSION.SDK_INT < 23 || pm.isIgnoringBatteryOptimizations(getPackageName());
    }
    @JavascriptInterface public void requestBatteryExempt() {
      runOnUiThread(() -> {
        try {
          startActivity(new android.content.Intent(android.provider.Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS, android.net.Uri.parse("package:" + getPackageName())));
        } catch (Exception e) { openAppSettings(); }
      });
    }
    @JavascriptInterface public void openAppSettings() {
      runOnUiThread(() -> {
        android.content.Intent i = new android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS, android.net.Uri.parse("package:" + getPackageName()));
        startActivity(i);
      });
    }
    @JavascriptInterface public void fetchFile(final String id, final String url, final String method, final String headers, final String body, final String name) {
      new Thread(() -> {
        HttpURLConnection c = null;
        try {
          c = (HttpURLConnection) new URL(url).openConnection();
          c.setRequestMethod(method);
          c.setConnectTimeout(20000); c.setReadTimeout(110000);
          JSONObject h = new JSONObject(headers);
          Iterator<String> it = h.keys();
          while (it.hasNext()) { String k = it.next(); c.setRequestProperty(k, h.getString(k)); }
          if (body != null && body.length() > 0) { c.setDoOutput(true); OutputStream os = c.getOutputStream(); os.write(body.getBytes("UTF-8")); os.close(); }
          int code = c.getResponseCode();
          InputStream is = code < 400 ? c.getInputStream() : c.getErrorStream();
          ByteArrayOutputStream bo = new ByteArrayOutputStream();
          if (is != null) { byte[] buf = new byte[16384]; int n; while ((n = is.read(buf)) > 0) { bo.write(buf, 0, n); if (bo.size() > 30000000) break; } }
          byte[] data = bo.toByteArray();
          String ct = c.getContentType() == null ? "" : c.getContentType().toLowerCase();
          JSONObject out = new JSONObject();
          out.put("status", code);
          String ra = c.getHeaderField("Retry-After"); if (ra != null) out.put("retry", ra);
          if (code >= 400) {
            String t = new String(data, "UTF-8"); out.put("body", t.length() > 600 ? t.substring(0, 600) : t);
          } else if (ct.startsWith("image/")) {
            out.put("path", saveImg(data, name, ct));
          } else {
            String t = new String(data, "UTF-8");
            Object parsed = new JSONTokener(t).nextValue();
            String[] hit = findInline(parsed);
            StringBuilder txt = new StringBuilder(); collectText(parsed, txt);
            if (txt.length() > 0) out.put("text", txt.toString());
            if (hit != null) out.put("path", saveImg(android.util.Base64.decode(hit[1], android.util.Base64.DEFAULT), name, hit[0]));
            else out.put("body", t.length() > 600 ? t.substring(0, 600) : t);
          }
          js("window.__nat(" + JSONObject.quote(id) + ",'resp'," + JSONObject.quote(out.toString()) + ")");
        } catch (Exception e) {
          js("window.__nat(" + JSONObject.quote(id) + ",'err'," + JSONObject.quote(String.valueOf(e.getMessage())) + ")");
        } finally { if (c != null) c.disconnect(); }
      }).start();
    }
    @JavascriptInterface public boolean saveToGallery(String path) {
      try {
        File f = new File(path.replace("file://", ""));
        String mime = f.getName().endsWith(".png") ? "image/png" : f.getName().endsWith(".webp") ? "image/webp" : "image/jpeg";
        if (android.os.Build.VERSION.SDK_INT >= 29) {
          android.content.ContentValues v = new android.content.ContentValues();
          v.put(android.provider.MediaStore.Images.Media.DISPLAY_NAME, f.getName());
          v.put(android.provider.MediaStore.Images.Media.MIME_TYPE, mime);
          v.put(android.provider.MediaStore.Images.Media.RELATIVE_PATH, "Pictures/MausBot");
          android.net.Uri u = getContentResolver().insert(android.provider.MediaStore.Images.Media.EXTERNAL_CONTENT_URI, v);
          if (u == null) return false;
          OutputStream os = getContentResolver().openOutputStream(u);
          FileInputStream in = new FileInputStream(f); byte[] b = new byte[16384]; int n; while ((n = in.read(b)) > 0) os.write(b, 0, n); in.close(); os.close();
          return true;
        } else {
          File dir = new File(android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_PICTURES), "MausBot");
          dir.mkdirs(); File o = new File(dir, f.getName());
          FileInputStream in = new FileInputStream(f); FileOutputStream os = new FileOutputStream(o); byte[] b = new byte[16384]; int n; while ((n = in.read(b)) > 0) os.write(b, 0, n); in.close(); os.close();
          android.media.MediaScannerConnection.scanFile(MainActivity.this, new String[]{o.getAbsolutePath()}, null, null);
          return true;
        }
      } catch (Exception e) { return false; }
    }
    @JavascriptInterface public void listen(String lang) {
      sttLang = lang == null ? "" : lang;
      if (android.os.Build.VERSION.SDK_INT >= 23 && checkSelfPermission(android.Manifest.permission.RECORD_AUDIO) != android.content.pm.PackageManager.PERMISSION_GRANTED) {
        runOnUiThread(() -> requestPermissions(new String[]{android.Manifest.permission.RECORD_AUDIO}, 78));
      } else startListen();
    }
    @JavascriptInterface public void stopListen() { runOnUiThread(() -> { try { if (sr != null) sr.stopListening(); } catch (Exception e) {} }); }
    @JavascriptInterface public void speak(final String text, final String voice, final float rate, final float pitch) {
      runOnUiThread(() -> initTts(() -> {
        try {
          tts.stop();
          if (voice != null && voice.length() > 0) for (android.speech.tts.Voice v : tts.getVoices()) if (v.getName().equals(voice)) { tts.setVoice(v); break; }
          tts.setSpeechRate(rate > 0 ? rate : 1f); tts.setPitch(pitch > 0 ? pitch : 1f);
          String t = text; int max = android.speech.tts.TextToSpeech.getMaxSpeechInputLength() - 10;
          int i = 0; boolean first = true;
          while (i < t.length()) { int e = Math.min(t.length(), i + max); tts.speak(t.substring(i, e), first ? android.speech.tts.TextToSpeech.QUEUE_FLUSH : android.speech.tts.TextToSpeech.QUEUE_ADD, null, "m" + i); first = false; i = e; }
        } catch (Exception e) {}
      }));
    }
    @JavascriptInterface public void stopSpeak() { runOnUiThread(() -> { try { if (tts != null) tts.stop(); } catch (Exception e) {} }); }
    @JavascriptInterface public void loadVoices() {
      runOnUiThread(() -> initTts(() -> {
        try {
          JSONArray a = new JSONArray();
          for (android.speech.tts.Voice v : tts.getVoices()) {
            JSONObject o = new JSONObject(); o.put("name", v.getName()); o.put("lang", v.getLocale().toLanguageTag()); o.put("q", v.getQuality()); o.put("net", v.isNetworkConnectionRequired()); a.put(o);
          }
          js("window.__voices&&window.__voices(" + JSONObject.quote(a.toString()) + ")");
        } catch (Exception e) { js("window.__voices&&window.__voices('[]')"); }
      }));
    }
    @JavascriptInterface public boolean saveDownload(String name, String mime, String text) {
      try {
        if (android.os.Build.VERSION.SDK_INT >= 29) {
          android.content.ContentValues v = new android.content.ContentValues();
          v.put(android.provider.MediaStore.Downloads.DISPLAY_NAME, name);
          v.put(android.provider.MediaStore.Downloads.MIME_TYPE, mime);
          v.put(android.provider.MediaStore.Downloads.RELATIVE_PATH, "Download");
          Uri u = getContentResolver().insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
          if (u == null) return false;
          OutputStream os = getContentResolver().openOutputStream(u); os.write(text.getBytes("UTF-8")); os.close(); return true;
        }
        File d = android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS); d.mkdirs();
        FileOutputStream os = new FileOutputStream(new File(d, name)); os.write(text.getBytes("UTF-8")); os.close(); return true;
      } catch (Exception e) { return false; }
    }
    @JavascriptInterface public boolean systemDark() { return (getResources().getConfiguration().uiMode & android.content.res.Configuration.UI_MODE_NIGHT_MASK) == android.content.res.Configuration.UI_MODE_NIGHT_YES; }
    @JavascriptInterface public void cancel(String id) {
      HttpURLConnection c = conns.remove(id);
      if (c != null) new Thread(c::disconnect).start();
    }
    @JavascriptInterface public void theme(final boolean dark) {
      runOnUiThread(() -> {
        int bg = Color.parseColor(dark ? "#0e0e0e" : "#f4f4f4");
        getWindow().setStatusBarColor(bg);
        getWindow().setNavigationBarColor(Color.parseColor(dark ? "#121212" : "#fcfcfc"));
        web.setBackgroundColor(Color.parseColor(dark ? "#121212" : "#fcfcfc"));
        if (android.os.Build.VERSION.SDK_INT >= 23) {
          int f = getWindow().getDecorView().getSystemUiVisibility();
          f = dark ? (f & ~View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR) : (f | View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR);
          if (android.os.Build.VERSION.SDK_INT >= 26) f = dark ? (f & ~View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR) : (f | View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR);
          getWindow().getDecorView().setSystemUiVisibility(f);
        }
      });
    }
    @JavascriptInterface public void share(final String text) {
      runOnUiThread(() -> {
        android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_SEND);
        i.setType("text/plain"); i.putExtra(android.content.Intent.EXTRA_TEXT, text);
        startActivity(android.content.Intent.createChooser(i, "Share"));
      });
    }
    private File outFile(String name) { File dir = new File(getFilesDir(), "img"); dir.mkdirs(); return new File(dir, name.replaceAll("[^A-Za-z0-9._-]", "_")); }
    @JavascriptInterface public boolean writeChunk(String name, String b64, boolean append) {
      try { FileOutputStream os = new FileOutputStream(outFile(name), append); os.write(android.util.Base64.decode(b64, 0)); os.close(); return true; } catch (Exception e) { return false; }
    }
    @JavascriptInterface public boolean shareFile(String name, final String mime, final String cap) {
      try {
        File f = outFile(name); if (!f.isFile()) return false;
        final Uri u = Uri.parse("content://com.zenny.maus.share/img/" + Uri.encode(f.getName()));
        runOnUiThread(() -> {
          android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_SEND);
          i.setType(mime); i.putExtra(android.content.Intent.EXTRA_STREAM, u);
          if (cap != null && cap.length() > 0) i.putExtra(android.content.Intent.EXTRA_TEXT, cap);
          i.setClipData(android.content.ClipData.newRawUri("file", u));
          i.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION);
          startActivity(android.content.Intent.createChooser(i, "Share"));
        });
        return true;
      } catch (Exception e) { return false; }
    }
    @JavascriptInterface public boolean saveFile(String name, String mime) {
      try {
        File f = outFile(name); if (!f.isFile()) return false;
        FileInputStream in = new FileInputStream(f); OutputStream os;
        if (android.os.Build.VERSION.SDK_INT >= 29) {
          android.content.ContentValues v = new android.content.ContentValues();
          v.put(android.provider.MediaStore.Downloads.DISPLAY_NAME, f.getName());
          v.put(android.provider.MediaStore.Downloads.MIME_TYPE, mime);
          v.put(android.provider.MediaStore.Downloads.RELATIVE_PATH, "Download");
          Uri u = getContentResolver().insert(android.provider.MediaStore.Downloads.EXTERNAL_CONTENT_URI, v);
          if (u == null) { in.close(); return false; }
          os = getContentResolver().openOutputStream(u);
        } else {
          File d = android.os.Environment.getExternalStoragePublicDirectory(android.os.Environment.DIRECTORY_DOWNLOADS); d.mkdirs();
          os = new FileOutputStream(new File(d, f.getName()));
        }
        byte[] b = new byte[16384]; int n; while ((n = in.read(b)) > 0) os.write(b, 0, n); in.close(); os.close(); return true;
      } catch (Exception e) { return false; }
    }
    @JavascriptInterface public String takeShared() { String s = sharedJson; sharedJson = null; return s == null ? "" : s; }
    @JavascriptInterface public boolean shareImage(final String src, final String cap) {
      try {
        File dir = new File(getFilesDir(), "img"); dir.mkdirs();
        File f;
        if (src.startsWith("file://")) f = new File(Uri.parse(src).getPath());
        else if (src.startsWith("data:")) {
          byte[] d = android.util.Base64.decode(src.substring(src.indexOf(',') + 1), 0);
          f = new File(dir, "share_" + System.currentTimeMillis() + (src.contains("png") ? ".png" : src.contains("webp") ? ".webp" : ".jpg"));
          FileOutputStream os = new FileOutputStream(f); os.write(d); os.close();
        } else return false;
        if (!f.getCanonicalPath().startsWith(dir.getCanonicalPath() + "/") || !f.isFile()) return false;
        final Uri u = Uri.parse("content://com.zenny.maus.share/img/" + Uri.encode(f.getName()));
        final String ty = f.getName().endsWith(".png") ? "image/png" : f.getName().endsWith(".webp") ? "image/webp" : "image/jpeg";
        runOnUiThread(() -> {
          android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_SEND);
          i.setType(ty); i.putExtra(android.content.Intent.EXTRA_STREAM, u);
          if (cap != null && cap.length() > 0) i.putExtra(android.content.Intent.EXTRA_TEXT, cap);
          i.setClipData(android.content.ClipData.newRawUri("image", u));
          i.addFlags(android.content.Intent.FLAG_GRANT_READ_URI_PERMISSION);
          startActivity(android.content.Intent.createChooser(i, "Share image"));
        });
        return true;
      } catch (Exception e) { return false; }
    }
    @JavascriptInterface public String listApps() {
      try {
        android.content.pm.PackageManager pm = getPackageManager();
        android.content.Intent m = new android.content.Intent(android.content.Intent.ACTION_MAIN).addCategory(android.content.Intent.CATEGORY_LAUNCHER);
        List<android.content.pm.ResolveInfo> l = pm.queryIntentActivities(m, 0);
        TreeMap<String, String> map = new TreeMap<>(String.CASE_INSENSITIVE_ORDER);
        for (android.content.pm.ResolveInfo r : l) { String pk = r.activityInfo.packageName; if (pk.equals(getPackageName())) continue; map.put(String.valueOf(r.loadLabel(pm)) + " " + pk, pk); }
        JSONArray a = new JSONArray();
        for (Map.Entry<String, String> e : map.entrySet()) { JSONObject o = new JSONObject(); o.put("n", e.getKey().substring(0, e.getKey().length() - e.getValue().length() - 1)); o.put("p", e.getValue()); a.put(o); }
        return a.toString();
      } catch (Exception e) { return "[]"; }
    }
    @JavascriptInterface public String openApp(String q) {
      try {
        q = q == null ? "" : q.trim();
        android.content.pm.PackageManager pm = getPackageManager();
        String pkg = null, label = q;
        if (q.matches("[A-Za-z0-9_]+(\\.[A-Za-z0-9_]+)+")) pkg = q;
        else {
          String ql = q.toLowerCase(); int best = 0;
          JSONArray a = new JSONArray(listApps());
          for (int i = 0; i < a.length(); i++) {
            String n = a.getJSONObject(i).getString("n").toLowerCase(); int sc = n.equals(ql) ? 3 : n.startsWith(ql) ? 2 : (ql.length() > 1 && n.contains(ql)) ? 1 : 0;
            if (sc > best) { best = sc; pkg = a.getJSONObject(i).getString("p"); label = a.getJSONObject(i).getString("n"); }
          }
        }
        if (pkg == null) return new JSONObject().put("ok", false).put("error", "No installed app matches \"" + q + "\"").toString();
        final android.content.Intent li = pm.getLaunchIntentForPackage(pkg);
        if (li == null) return new JSONObject().put("ok", false).put("error", "That app is not installed or can't be opened").toString();
        li.addFlags(android.content.Intent.FLAG_ACTIVITY_NEW_TASK);
        runOnUiThread(() -> { try { startActivity(li); } catch (Exception e) {} });
        return new JSONObject().put("ok", true).put("app", label).toString();
      } catch (Exception e) { return "{\"ok\":false,\"error\":\"launch failed\"}"; }
    }
    @JavascriptInterface public boolean calHasPerm() { return android.os.Build.VERSION.SDK_INT < 23 || checkSelfPermission("android.permission.READ_CALENDAR") == android.content.pm.PackageManager.PERMISSION_GRANTED; }
    @JavascriptInterface public void calRequest() { runOnUiThread(() -> requestPermissions(new String[]{"android.permission.READ_CALENDAR"}, 79)); }
    @JavascriptInterface public String calEvents(long from, long to, int max) {
      JSONArray out = new JSONArray();
      try {
        android.net.Uri.Builder b = android.provider.CalendarContract.Instances.CONTENT_URI.buildUpon();
        android.content.ContentUris.appendId(b, from); android.content.ContentUris.appendId(b, to);
        android.database.Cursor c = getContentResolver().query(b.build(), new String[]{"title", "begin", "end", "eventLocation", "allDay", "calendar_displayName"}, null, null, "begin ASC");
        if (c != null) {
          while (c.moveToNext() && out.length() < max) {
            JSONObject o = new JSONObject();
            o.put("t", c.getString(0)); o.put("b", c.getLong(1)); o.put("e", c.getLong(2)); o.put("l", c.getString(3)); o.put("ad", c.getInt(4) == 1); o.put("c", c.getString(5));
            out.put(o);
          }
          c.close();
        }
      } catch (Exception e) {}
      return out.toString();
    }
    @JavascriptInterface public boolean addCalendarEvent(final String title, final long s, final long e, final String loc, final String notes) {
      try {
        final android.content.Intent i = new android.content.Intent(android.content.Intent.ACTION_INSERT, android.provider.CalendarContract.Events.CONTENT_URI);
        i.putExtra("title", title); i.putExtra("beginTime", s); i.putExtra("endTime", e);
        if (loc != null && loc.length() > 0) i.putExtra("eventLocation", loc);
        if (notes != null && notes.length() > 0) i.putExtra("description", notes);
        if (i.resolveActivity(getPackageManager()) == null) return false;
        runOnUiThread(() -> { try { startActivity(i); } catch (Exception x) {} });
        return true;
      } catch (Exception x) { return false; }
    }
    @JavascriptInterface public void secretSet(String name, String value) { SecretStore.set(MainActivity.this, name, value); }
    @JavascriptInterface public String secretGet(String name) { return SecretStore.get(MainActivity.this, name); }
    @JavascriptInterface public void secure(final boolean on) {
      runOnUiThread(() -> { if (on) getWindow().addFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE); else getWindow().clearFlags(android.view.WindowManager.LayoutParams.FLAG_SECURE); });
    }
    @JavascriptInterface public void keepAwake(final boolean on) { runOnUiThread(() -> web.setKeepScreenOn(on)); }
    @JavascriptInterface public void exit() { runOnUiThread(() -> finish()); }
  }

  @Override protected void onResume() { super.onResume(); if (web != null) web.evaluateJavascript("window.__resume&&window.__resume()", null); }
  @Override protected void onNewIntent(android.content.Intent i) { super.onNewIntent(i); setIntent(i); captureShare(i); if (sharedJson != null) js("window.__chkShare&&window.__chkShare()"); }

  @Override public void onConfigurationChanged(android.content.res.Configuration nc) {
    super.onConfigurationChanged(nc);
    web.evaluateJavascript("window.__sys&&window.__sys()", null);
  }

  @Override public void onBackPressed() {
    web.evaluateJavascript("window.__back && window.__back()", v -> { if (!"true".equals(v)) finish(); });
  }
}
