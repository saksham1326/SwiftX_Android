package app.swiftx.wallet;

import android.webkit.JavascriptInterface;
import android.view.WindowManager;
import android.os.Bundle;
import android.webkit.WebView;
import android.widget.FrameLayout;
import androidx.biometric.BiometricManager;
import androidx.biometric.BiometricPrompt;
import androidx.core.content.ContextCompat;
import androidx.fragment.app.FragmentActivity;
import java.util.concurrent.Executor;

public class WalletActivity extends FragmentActivity {
    private WebView wallet;

    private BiometricPrompt biometricPrompt;

    public class DeviceLock {
        @JavascriptInterface public boolean available() {
            return BiometricManager.from(WalletActivity.this).canAuthenticate(
                    BiometricManager.Authenticators.BIOMETRIC_STRONG
                            | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                    == BiometricManager.BIOMETRIC_SUCCESS;
        }

        @JavascriptInterface public void authenticate(int request) {
            runOnUiThread(() -> {
                if (!available()) { result(request, false); return; }
                Executor executor = ContextCompat.getMainExecutor(WalletActivity.this);
                biometricPrompt = new BiometricPrompt(WalletActivity.this, executor,
                        new BiometricPrompt.AuthenticationCallback() {
                    @Override public void onAuthenticationSucceeded(BiometricPrompt.AuthenticationResult auth) {
                        result(request, true);
                    }
                    @Override public void onAuthenticationError(int code, CharSequence message) {
                        result(request, false);
                    }
                    @Override public void onAuthenticationFailed() { }
                });
                BiometricPrompt.PromptInfo prompt = new BiometricPrompt.PromptInfo.Builder()
                        .setTitle("Confirm with biometrics")
                        .setSubtitle("Authorize this SwiftX payment")
                        .setAllowedAuthenticators(BiometricManager.Authenticators.BIOMETRIC_STRONG
                                | BiometricManager.Authenticators.DEVICE_CREDENTIAL)
                        .build();
                biometricPrompt.authenticate(prompt);
            });
        }

        private void result(int request, boolean ok) {
            wallet.evaluateJavascript("biometricResult(" + request + "," + ok + ")", null);
        }
    }

    @Override protected void onStop() {
        wallet.evaluateJavascript("typeof relock==='function' && relock()", null);
        super.onStop();
    }

    @Override public void onBackPressed() {
        wallet.evaluateJavascript("typeof walletBack === 'function' && walletBack()", handled -> {
            if (!"true".equals(handled)) super.onBackPressed();
        });
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        FrameLayout frame = new FrameLayout(this);
        frame.setBackgroundColor(0xff103e34);
        frame.setOnApplyWindowInsetsListener((view, insets) -> {
            view.setPadding(insets.getSystemWindowInsetLeft(), insets.getSystemWindowInsetTop(),
                insets.getSystemWindowInsetRight(), insets.getSystemWindowInsetBottom());
            return insets.consumeSystemWindowInsets();
        });
        wallet = new WebView(this);
        wallet.getSettings().setJavaScriptEnabled(true);
        wallet.getSettings().setDomStorageEnabled(false);
        frame.addView(wallet);
        setContentView(frame);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        wallet.addJavascriptInterface(new DeviceLock(), "DeviceLock");
        wallet.loadUrl("file:///android_asset/wallet.html");
    }
}
