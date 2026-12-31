package app.kampusone.ocr;

import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Matrix;
import android.graphics.Rect;
import com.google.mlkit.vision.text.Text;
import java.util.ArrayList;
import android.media.ExifInterface;
import android.net.Uri;
import android.util.Base64;
import com.facebook.react.bridge.Promise;
import com.facebook.react.bridge.ReactApplicationContext;
import com.facebook.react.bridge.ReactContextBaseJavaModule;
import com.facebook.react.bridge.ReactMethod;
import com.google.android.gms.tasks.Tasks;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.TextRecognition;
import com.google.mlkit.vision.text.TextRecognizer;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.LinkedBlockingQueue;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;

/** One page at a time. No image files, transcript logs or network OCR calls. */
public final class KampusOcrModule extends ReactContextBaseJavaModule {
  private static final int BYTES = 8 * 1024 * 1024;
  private final Set<String> pending = ConcurrentHashMap.newKeySet();
  private final ThreadPoolExecutor worker = new ThreadPoolExecutor(
      1, 1, 30, TimeUnit.SECONDS, new LinkedBlockingQueue<>(2));
  private volatile boolean stopped;
  private TextRecognizer recognizer; // Only accessed on the worker thread.

  KampusOcrModule(ReactApplicationContext context) {
    super(context);
    worker.allowCoreThreadTimeOut(true);
  }

  @Override public String getName() { return "KampusOcr"; }

  private byte[] bytes(String input) throws IOException {
    if (!input.startsWith("content://") && !input.startsWith("file://")) {
      if (input.length() > 11184812) throw new IOException();
      byte[] data = Base64.decode(input, Base64.DEFAULT);
      if (data.length > BYTES) throw new IOException();
      return data;
    }
    ReactApplicationContext context = getReactApplicationContext();
    Uri uri = Uri.parse(input);
    InputStream source;
    if (input.startsWith("file://")) {
      if (uri.getPath() == null) throw new IOException();
      File file = new File(uri.getPath()).getCanonicalFile();
      String root = context.getCacheDir().getCanonicalPath() + File.separator;
      if (!file.getPath().startsWith(root) || !file.isFile() || file.length() > BYTES) throw new IOException();
      source = new FileInputStream(file);
    } else {
      source = context.getContentResolver().openInputStream(uri);
    }
    if (source == null) throw new IOException();
    try (InputStream in = source; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
      byte[] line = new byte[32768];
      int n;
      while ((n = in.read(line)) != -1) {
        if (out.size() + n > BYTES) throw new IOException();
        out.write(line, 0, n);
      }
      return out.toByteArray();
    }
  }

  private Bitmap decode(String input) throws IOException {
    byte[] data = bytes(input);
    BitmapFactory.Options opts = new BitmapFactory.Options();
    opts.inJustDecodeBounds = true;
    BitmapFactory.decodeByteArray(data, 0, data.length, opts);
    int width = opts.outWidth, height = opts.outHeight;
    if (width < 16 || height < 16 || width > 20000 || height > 20000) throw new IOException();
    if (!"image/jpeg".equals(opts.outMimeType) && !"image/png".equals(opts.outMimeType)
        && !"image/webp".equals(opts.outMimeType)) throw new IOException();
    opts.inSampleSize = 1;
    while ((long)width * height / opts.inSampleSize / opts.inSampleSize > 4500000 ||
           Math.max(width, height) / opts.inSampleSize > 3000) opts.inSampleSize *= 2;
    opts.inJustDecodeBounds = false;
    Bitmap bitmap = BitmapFactory.decodeByteArray(data, 0, data.length, opts);
    if (bitmap == null) throw new IOException();
    int rotation = 1;
    try (InputStream exif = new ByteArrayInputStream(data)) {
      rotation = new ExifInterface(exif).getAttributeInt(ExifInterface.TAG_ORIENTATION, 1);
    } catch (IOException ignored) { /* A scan may have no EXIF metadata. */ }
    Matrix m = new Matrix();
    switch (rotation) {
      case 2: m.setScale(-1, 1); break;
      case 3: m.setRotate(180); break;
      case 4: m.setScale(1, -1); break;
      case 5: m.setRotate(90); m.postScale(-1, 1); break;
      case 6: m.setRotate(90); break;
      case 7: m.setRotate(-90); m.postScale(-1, 1); break;
      case 8: m.setRotate(-90); break;
      default: return bitmap;
    }
    Bitmap upright = Bitmap.createBitmap(bitmap, 0, 0, bitmap.getWidth(), bitmap.getHeight(), m, false);
    if (upright != bitmap) bitmap.recycle();
    return upright;
  }

  @ReactMethod public void cancel(String token) { pending.remove(token); }

  // A grade sheet is often returned column-by-column by ML Kit. Keep prose
  // extraction unchanged and reconstruct rows only when explicitly requested.
  static String orderedRows(Text document) {
    ArrayList<Text.Line> cells=new ArrayList<>();
    for(Text.TextBlock block:document.getTextBlocks())for(Text.Line line:block.getLines()) {
      if(line.getBoundingBox()==null || cells.size()>=1000)return document.getText();
      cells.add(line);
    }
    cells.sort((a,b)->Integer.compare(a.getBoundingBox().centerY(),b.getBoundingBox().centerY()));
    StringBuilder out=new StringBuilder();
    int start=0;
    while(start<cells.size()){
      Rect first=cells.get(start).getBoundingBox();
      int end=start+1;
      while(end<cells.size()){
        Rect rect=cells.get(end).getBoundingBox();
        if(rect.centerY()-first.centerY()>Math.min(first.height(),rect.height())*.5)break;
        end++;
      }
      cells.subList(start,end).sort((a,b)->Integer.compare(a.getBoundingBox().left,b.getBoundingBox().left));
      if(start!=0)out.append('\n');
      for(int i=start;i<end;i++){
        if(i!=start)out.append('\t');
        out.append(cells.get(i).getText().replace('\t',' ').trim());
      }
      start=end;
    }
    return out.toString();
  }

  // Class broadsheets often print headings bottom-to-top. Re-read the same
  // bitmap rotated clockwise, retaining the x position of the original column.
  // Never return names, student IDs or full lines from this pass.
  private static String classCells(Text page, Text rotated, String serial) {
    org.json.JSONArray headings = new org.json.JSONArray();
    org.json.JSONArray marks = new org.json.JSONArray();
    org.json.JSONArray numbers = new org.json.JSONArray();
    for (Text.TextBlock block : rotated.getTextBlocks()) for (Text.Line line : block.getLines()) {
      Rect rect = line.getBoundingBox();
      String value = line.getText().trim().replaceAll("\\s+", "");
      if (rect == null || !value.matches("(?i)[a-z]{2,8}[-_]?\\d{2,4}[a-z]?(?:\\(\\d{1,2}(?:\\.\\d+)?\\))?")) continue;
      if (headings.length() >= 40) return null;
      headings.put(new org.json.JSONArray().put(rect.centerY()).put(value));
    }
    if (headings.length() < 2) return null;
    for (Text.TextBlock block : page.getTextBlocks()) for (Text.Line line : block.getLines())
      for (Text.Element cell : line.getElements()) {
        Rect r = cell.getBoundingBox();
        if (r == null || r.height() < 1) continue;
        String value = cell.getText().trim();
        if (value.matches("\\d{1,6}\\.?") && Integer.parseInt(value.replace(".", "")) == Integer.parseInt(serial)) {
          numbers.put(new org.json.JSONArray().put(r.centerX()).put(r.centerY()).put(r.height()));
        } else if (value.matches("(?i)[a-f][+-]?|abs")) {
          marks.put(new org.json.JSONArray().put(r.centerX()).put(r.centerY()).put(r.height()).put(value));
        }
        if (marks.length() > 1800 || numbers.length() > 32) return null;
      }
    return new org.json.JSONArray().put(headings).put(numbers).put(marks).toString();
  }

  @ReactMethod public void read(String token, String input, Promise result) { readPage(token,input,false,null,result); }
  @ReactMethod public void readRows(String token, String input, Promise result) { readPage(token,input,true,null,result); }
  @ReactMethod public void readClassRows(String token, String input, String serial, Promise result) {
    if (serial == null || !serial.matches("[1-9]\\d{0,5}")) { result.resolve(null); return; }
    readPage(token,input,true,serial,result);
  }
  private void readPage(String token, String input, boolean rows, String serial, Promise result) {
    if (stopped || !pending.add(token)) { result.resolve(null); return; }
    try {
      worker.execute(() -> {
        String text = null;
        try {
          if (!stopped && pending.contains(token)) {
            Bitmap bitmap = decode(input);
            if (!stopped && pending.contains(token)) {
              if (recognizer == null)
                recognizer = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
              Text document = Tasks.await(recognizer.process(InputImage.fromBitmap(bitmap, 0)),
                  18L, TimeUnit.SECONDS);
              String words = (rows ? orderedRows(document) : document.getText()).trim();
              if (!words.isEmpty() && words.length() <= 45000) text = words;
              if (serial != null && pending.contains(token) && !stopped) {
                Text rotated = Tasks.await(recognizer.process(InputImage.fromBitmap(bitmap, 90)), 12L, TimeUnit.SECONDS);
                String layout = classCells(document, rotated, serial);
                if (layout != null) text = layout;
              }
            }
            // Do not recycle a bitmap while an asynchronous task is still using it.
            bitmap.recycle();
          }
        } catch (Exception ignored) {
          // Never log the image, file path or recognized characters.
          if (recognizer != null) { recognizer.close(); recognizer = null; }
        } finally {
          boolean live = pending.remove(token);
          if (!stopped) result.resolve(live ? text : null);
        }
      });
    } catch (RejectedExecutionException busy) {
      pending.remove(token);
      result.resolve(null);
    }
  }

  @Override public void invalidate() {
    stopped = true;
    pending.clear();
    // Close behind any running task, never while native code is using the bitmap.
    worker.getQueue().clear();
    if (!worker.isShutdown()) {
      worker.execute(() -> { if (recognizer != null) recognizer.close(); recognizer = null; });
      worker.shutdown();
    }
    super.invalidate();
  }
}
