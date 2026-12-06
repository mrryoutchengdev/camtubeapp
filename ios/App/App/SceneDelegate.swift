import UIKit
import WebKit
import Capacitor

private final class CamTubeOrientationHandler: NSObject, WKScriptMessageHandler {
    weak var windowScene: UIWindowScene?

    init(windowScene: UIWindowScene?) {
        self.windowScene = windowScene
    }

    func userContentController(_ userContentController: WKUserContentController, didReceive message: WKScriptMessage) {
        guard let mode = message.body as? String else { return }
        DispatchQueue.main.async { [weak self] in
            let nextMask: UIInterfaceOrientationMask
            let targetOrientation: UIInterfaceOrientation
            switch mode {
            case "landscape":
                nextMask = .landscape
                targetOrientation = .landscapeRight
            case "unlock":
                nextMask = [.portrait, .landscapeLeft, .landscapeRight]
                targetOrientation = .unknown
            default:
                nextMask = .portrait
                targetOrientation = .portrait
            }
            AppDelegate.orientationLock = nextMask
            if #available(iOS 16.0, *) {
                self?.windowScene?.requestGeometryUpdate(.iOS(interfaceOrientations: nextMask)) { _ in }
                self?.windowScene?.windows.first?.rootViewController?.setNeedsUpdateOfSupportedInterfaceOrientations()
            } else if targetOrientation != .unknown {
                UIDevice.current.setValue(targetOrientation.rawValue, forKey: "orientation")
                UIViewController.attemptRotationToDeviceOrientation()
            }
        }
    }
}

class SceneDelegate: UIResponder, UIWindowSceneDelegate {
    var window: UIWindow?
    private var orientationHandler: CamTubeOrientationHandler?

    func scene(_ scene: UIScene, willConnectTo session: UISceneSession, options connectionOptions: UIScene.ConnectionOptions) {
        guard let windowScene = scene as? UIWindowScene else { return }

        window = UIWindow(windowScene: windowScene)
        let bridgeVC = CAPBridgeViewController()
        window?.rootViewController = bridgeVC
        window?.makeKeyAndVisible()

        SceneDelegateProxy.shared.scene(scene, willConnectTo: session, options: connectionOptions)

        let handler = CamTubeOrientationHandler(windowScene: windowScene)
        self.orientationHandler = handler
        DispatchQueue.main.async {
            bridgeVC.webView?.configuration.userContentController.removeScriptMessageHandler(forName: "camtubeOrientation")
            bridgeVC.webView?.configuration.userContentController.add(handler, name: "camtubeOrientation")
        }
    }

    func scene(_ scene: UIScene, openURLContexts URLContexts: Set<UIOpenURLContext>) {
        SceneDelegateProxy.shared.scene(scene, openURLContexts: URLContexts)
    }

    func scene(_ scene: UIScene, continue userActivity: NSUserActivity) {
        SceneDelegateProxy.shared.scene(scene, continue: userActivity)
    }
}
