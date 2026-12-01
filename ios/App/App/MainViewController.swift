import Capacitor

/// Contrôleur principal : enregistre les modules natifs propres à GolFissa.
class MainViewController: CAPBridgeViewController {
    override open func capacitorDidLoad() {
        bridge?.registerPluginInstance(AppleSignInPlugin())
    }
}
