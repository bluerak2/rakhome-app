package __PACKAGE__;

import android.app.Activity;
import android.content.ContentResolver;
import android.content.Intent;
import android.database.Cursor;
import android.net.Uri;
import android.provider.OpenableColumns;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient.FileChooserParams;
import android.webkit.WebView;
import androidx.activity.result.ActivityResultLauncher;
import androidx.activity.result.contract.ActivityResultContracts;
import androidx.core.content.FileProvider;
import com.getcapacitor.Bridge;
import com.getcapacitor.BridgeActivity;
import com.getcapacitor.BridgeWebChromeClient;
import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {

  @Override
  protected void load() {
    super.load();
    try {
      if (bridge != null && bridge.getWebView() != null) {
        bridge.getWebView().setWebChromeClient(new RakChromeClient(bridge));
      }
    } catch (Exception e) {
      android.util.Log.w("RakHome", "WebChromeClient patch skipped: " + e.getMessage());
    }
  }

  // 사진 고르기 보강: 고른 content:// URI를 앱 캐시로 먼저 복사한 뒤 FileProvider URI로 WebView에 넘긴다.
  // (WebView가 content://를 못 읽거나 클라우드 사진 스트림이 중간에 끊기는 문제 방지)
  public static class RakChromeClient extends BridgeWebChromeClient {
    private final Bridge b;
    private ValueCallback<Uri[]> pending;
    private final ActivityResultLauncher picker;

    public RakChromeClient(Bridge bridge) {
      super(bridge);
      this.b = bridge;
      this.picker = bridge.registerForActivityResult(
        new ActivityResultContracts.StartActivityForResult(),
        result -> {
          ValueCallback<Uri[]> cb = pending;
          pending = null;
          if (cb == null) return;
          Uri[] out = null;
          try {
            if (result.getResultCode() == Activity.RESULT_OK && result.getData() != null) {
              Intent data = result.getData();
              List<Uri> uris = new ArrayList<>();
              if (data.getClipData() != null) {
                for (int i = 0; i < data.getClipData().getItemCount(); i++) {
                  Uri u = data.getClipData().getItemAt(i).getUri();
                  if (u != null) uris.add(u);
                }
              } else if (data.getData() != null) {
                uris.add(data.getData());
              }
              if (!uris.isEmpty()) {
                List<Uri> copied = new ArrayList<>();
                for (Uri u : uris) {
                  Uri c = copyToCache(u);
                  copied.add(c != null ? c : u);
                }
                out = copied.toArray(new Uri[0]);
              }
            }
          } catch (Exception e) {
            android.util.Log.w("RakHome", "file result error: " + e.getMessage());
          }
          cb.onReceiveValue(out);
        }
      );
    }

    private Uri copyToCache(Uri src) {
      if (src == null) return null;
      try {
        ContentResolver cr = b.getContext().getContentResolver();
        String mime = null;
        try { mime = cr.getType(src); } catch (Exception e) {}
        String name = null;
        try (Cursor c = cr.query(src, new String[] { OpenableColumns.DISPLAY_NAME }, null, null, null)) {
          if (c != null && c.moveToFirst()) {
            int idx = c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
            if (idx >= 0) name = c.getString(idx);
          }
        } catch (Exception e) {}
        String ext = "";
        if (name != null) {
          int dot = name.lastIndexOf('.');
          if (dot >= 0 && dot < name.length() - 1) ext = name.substring(dot).toLowerCase();
        }
        if (ext.length() > 6 || !ext.matches("\\.[a-z0-9]+")) ext = "";
        if (ext.isEmpty() && mime != null) ext = extFromMime(mime);
        InputStream raw = cr.openInputStream(src);
        if (raw == null) return null;
        BufferedInputStream in = new BufferedInputStream(raw);
        in.mark(32);
        byte[] head = new byte[16];
        int n = 0;
        try { n = in.read(head, 0, 16); } catch (Exception e) {}
        in.reset();
        if (ext.isEmpty()) ext = extFromMagic(head, n);
        if (ext.isEmpty() && mime != null) ext = extFromMime(mime);
        File dir = new File(b.getContext().getCacheDir(), "rakhome_picks");
        if (!dir.exists()) dir.mkdirs();
        try {
          File[] olds = dir.listFiles();
          long cut = System.currentTimeMillis() - 3L * 24 * 3600 * 1000;
          if (olds != null) {
            for (File f : olds) if (f.isFile() && f.lastModified() < cut) f.delete();
          }
        } catch (Exception e) {}
        File dst = new File(dir, "pick_" + System.currentTimeMillis() + "_" + (int) (Math.random() * 10000) + ext);
        try (InputStream in2 = in; FileOutputStream out = new FileOutputStream(dst)) {
          byte[] buf = new byte[32768];
          int r;
          while ((r = in2.read(buf)) > 0) out.write(buf, 0, r);
        }
        return FileProvider.getUriForFile(b.getContext(), b.getContext().getPackageName() + ".fileprovider", dst);
      } catch (Exception e) {
        android.util.Log.w("RakHome", "copyToCache failed: " + e.getMessage());
        return null;
      }
    }

    private static String extFromMime(String mime) {
      String m = mime.toLowerCase();
      if (m.contains("jpeg") || m.contains("jpg")) return ".jpg";
      if (m.contains("png")) return ".png";
      if (m.contains("webp")) return ".webp";
      if (m.contains("gif")) return ".gif";
      if (m.contains("bmp")) return ".bmp";
      if (m.contains("avif")) return ".avif";
      if (m.contains("heic") || m.contains("heif")) return ".heic";
      return "";
    }

    private static String extFromMagic(byte[] h, int n) {
      if (n >= 3 && (h[0] & 0xFF) == 0xFF && (h[1] & 0xFF) == 0xD8 && (h[2] & 0xFF) == 0xFF) return ".jpg";
      if (n >= 8 && (h[0] & 0xFF) == 0x89 && h[1] == 0x50 && h[2] == 0x4E && h[3] == 0x47) return ".png";
      if (n >= 4 && h[0] == 0x47 && h[1] == 0x49 && h[2] == 0x46) return ".gif";
      if (n >= 12 && h[0] == 0x52 && h[1] == 0x49 && h[2] == 0x46 && h[3] == 0x46 && h[8] == 0x57 && h[9] == 0x45 && h[10] == 0x42 && h[11] == 0x50) return ".webp";
      if (n >= 12) {
        String brand = new String(h, 4, 8);
        if (brand.startsWith("ftypavif")) return ".avif";
        if (brand.startsWith("ftypheic") || brand.startsWith("ftypheix") || brand.startsWith("ftyphevc") || brand.startsWith("ftypmif1") || brand.startsWith("ftypmsf1")) return ".heic";
      }
      return "";
    }

    @Override
    public boolean onShowFileChooser(WebView webView, ValueCallback<Uri[]> filePathCallback, FileChooserParams params) {
      if (filePathCallback == null) return false;
      if (pending != null) {
        try { pending.onReceiveValue(null); } catch (Exception e) {}
      }
      pending = filePathCallback;
      try {
        Intent intent = params.createIntent();
        if (params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) {
          intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
        }
        String type = intent.getType();
        if (type == null || type.isEmpty() || type.equals("application/octet-stream")) {
          intent.setType("*/*");
          String[] accepts = params.getAcceptTypes();
          if (accepts != null && accepts.length > 0 && accepts[0] != null && accepts[0].startsWith("image/")) {
            intent.setType("image/*");
          }
        }
        picker.launch(intent);
        return true;
      } catch (Exception e) {
        pending = null;
        try { filePathCallback.onReceiveValue(null); } catch (Exception ex) {}
        return false;
      }
    }
  }
}
