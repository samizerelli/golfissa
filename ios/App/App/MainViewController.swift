import Capacitor
import WebKit

/// Contrôleur principal : enregistre les modules natifs propres à GolFissa.
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(AppleSignInPlugin())
        // Les builds Xcode / TestFlight portent un reçu « sandboxReceipt » (contrairement à l'App Store « receipt »).
        // On marque la WebView dès le début du document pour exclure d'office ces installations des statistiques.
        let isSandbox = Bundle.main.appStoreReceiptURL?.lastPathComponent == "sandboxReceipt"
        #if DEBUG
        let isTestFlight = true
        #else
        let isTestFlight = isSandbox
        #endif
        if isTestFlight, let webView = bridge?.webView {
            let script = WKUserScript(
                source: "window.__GF_TESTFLIGHT__ = true;",
                injectionTime: .atDocumentStart,
                forMainFrameOnly: true
            )
            webView.configuration.userContentController.addUserScript(script)
        }
    }
}
