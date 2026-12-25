import Cocoa
import WebKit

// 데스크 크루를 맥 앱으로 여는 창. 앱에 든 Node로 서버를 켜고 그 화면을 보여준다.

final class App: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate {
    private var server = Process()
    /** 이 앱이 꺼지면 이 줄도 끊긴다. 서버는 이것을 보고 함께 끝난다 */
    private var lifeline = Pipe()
    private var window: NSWindow!
    private var web: WKWebView!
    private var address: URL?
    /** 이 앱의 서버가 연 주소. 연습 모드에서 실제 모드를 켜면 둘이 된다 */
    private var served = Set<String>()
    private var printed = ""
    private var quitting = false

    func applicationDidFinishLaunching(_ notification: Notification) {
        buildMenu()
        let configuration = WKWebViewConfiguration()
        web = WKWebView(frame: .zero, configuration: configuration)
        web.navigationDelegate = self
        web.uiDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1360, height: 880), styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
        window.title = "데스크 크루"
        window.minSize = NSSize(width: 720, height: 520)
        window.isReleasedWhenClosed = false
        window.contentView = web
        window.center()
        window.setFrameAutosaveName("main")
        window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        startServer()
    }

    private func startServer() {
        let bundle = Bundle.main
        server = Process()
        lifeline = Pipe()
        address = nil
        served = []
        printed = ""
        server.executableURL = bundle.bundleURL.appendingPathComponent("Contents/MacOS/node")
        server.arguments = [bundle.resourceURL!.appendingPathComponent("app/src/main.ts").path, "--no-open"] + CommandLine.arguments.dropFirst().filter { $0 == "--demo" }
        var environment = ProcessInfo.processInfo.environment
        environment["DESK_CREW_APP"] = bundle.bundlePath
        server.environment = environment
        server.currentDirectoryURL = FileManager.default.homeDirectoryForCurrentUser
        server.standardInput = lifeline
        let output = Pipe()
        server.standardOutput = output
        server.standardError = output
        output.fileHandleForReading.readabilityHandler = { handle in
            let data = handle.availableData
            if data.isEmpty { handle.readabilityHandler = nil }
            let text = String(decoding: data, as: UTF8.self)
            DispatchQueue.main.async { self.read(text) }
        }
        server.terminationHandler = { _ in
            // 마지막에 쓴 글을 다 읽은 뒤에 알린다.
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { self.serverEnded() }
        }
        do { try server.run() } catch { fail("앱을 시작하지 못했습니다.", error.localizedDescription) }
    }

    /** 서버가 알려준 주소를 연다. 터미널에서 이미 켜 둔 앱이 있으면 그 주소가 온다. */
    private func read(_ text: String) {
        printed = String((printed + text).suffix(4000))
        for line in printed.components(separatedBy: "\n") where line.contains("실행했습니다: ") {
            served.insert(line.components(separatedBy: "실행했습니다: ")[1])
        }
        guard address == nil, let range = printed.range(of: #"http://127\.0\.0\.1:\d+"#, options: .regularExpression) else { return }
        address = URL(string: String(printed[range]))
        web.load(URLRequest(url: address!))
    }

    private func serverEnded() {
        if quitting { NSApp.reply(toApplicationShouldTerminate: true); return }
        // 이미 켜 둔 앱에 붙었으면 이쪽 서버는 바로 끝나는 것이 맞다.
        if printed.contains("이미 실행 중입니다") { return }
        fail("데스크 크루가 멈췄습니다.", printed.trimmingCharacters(in: .whitespacesAndNewlines))
    }

    private func fail(_ title: String, _ detail: String) {
        let alert = NSAlert()
        alert.messageText = title
        alert.informativeText = String(detail.suffix(600))
        alert.runModal()
        exit(1)
    }

    // ── 끄기. 창을 닫아도 하던 일은 계속하고, 종료(⌘Q)해야 끝난다 ──

    func applicationShouldHandleReopen(_ sender: NSApplication, hasVisibleWindows: Bool) -> Bool {
        window.makeKeyAndOrderFront(nil)
        return true
    }

    func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
        if quitting { return .terminateLater }
        guard server.isRunning else { return .terminateNow }
        let working = isWorking()
        if working != false {
            let alert = NSAlert()
            alert.messageText = working == nil ? "진행 중인 작업이 있는지 확인하지 못했습니다" : "진행 중인 작업이 있습니다"
            alert.informativeText = "종료하면 하던 작업이 중단됩니다. 다시 켜서 이어서 실행할 수 있습니다. 창만 닫으면 작업은 계속됩니다."
            alert.addButton(withTitle: "취소")
            alert.addButton(withTitle: "종료")
            if alert.runModal() == .alertFirstButtonReturn { return .terminateCancel }
            guard server.isRunning else { return .terminateNow }
        }
        quitting = true
        server.terminate()
        // 서버가 스스로 끝나는 시간(12초)이 지나도 남아 있으면 강제로 끝낸다.
        let pid = server.processIdentifier
        DispatchQueue.main.asyncAfter(deadline: .now() + 15) { kill(pid, SIGKILL) }
        return .terminateLater
    }

    /** 답을 받지 못했으면 nil. 모르면서 없다고 하면 하던 일을 묻지 않고 끊게 된다. */
    private func isWorking() -> Bool? {
        var unknown = false
        for address in served {
            guard let url = URL(string: address + "/api/state") else { continue }
            var request = URLRequest(url: url)
            request.timeoutInterval = 3
            var runs: [[String: Any]]?
            let done = DispatchSemaphore(value: 0)
            URLSession.shared.dataTask(with: request) { data, _, _ in
                let state = data.flatMap { try? JSONSerialization.jsonObject(with: $0) } as? [String: Any]
                runs = state?["runs"] as? [[String: Any]]
                done.signal()
            }.resume()
            guard done.wait(timeout: .now() + 4) == .success, let found = runs else { unknown = true; continue }
            if found.contains(where: { ["queued", "running"].contains($0["status"] as? String ?? "") }) { return true }
        }
        return unknown ? nil : false
    }

    // ── 화면 ──

    private func isOurs(_ url: URL) -> Bool { url.scheme == "http" && ["127.0.0.1", "localhost"].contains(url.host ?? "") }

    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url, !isOurs(url), url.scheme != "about" else { return decisionHandler(.allow) }
        openOutside(url)
        decisionHandler(.cancel)
    }

    /** 새 창으로 여는 링크는 쓰던 브라우저에서 연다. */
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        if let url = action.request.url { openOutside(url) }
        return nil
    }

    private func openOutside(_ url: URL) {
        if ["http", "https"].contains(url.scheme ?? "") { NSWorkspace.shared.open(url) }
    }

    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel()
        panel.allowsMultipleSelection = parameters.allowsMultipleSelection
        panel.beginSheetModal(for: window) { completionHandler($0 == .OK ? panel.urls : nil) }
    }

    /** 터미널에서 켜 둔 앱에 붙어 있었는데 그 앱이 꺼졌으면, 새로고침할 때 이쪽에서 새로 켠다. */
    func webView(_ webView: WKWebView, didFailProvisionalNavigation navigation: WKNavigation!, withError error: Error) {
        let refused = (error as NSError).code == NSURLErrorCannotConnectToHost
        if refused && !server.isRunning && !quitting { startServer() }
    }

    func webViewWebContentProcessDidTerminate(_ webView: WKWebView) { reload() }

    @objc func reload() {
        guard let address = address else { return }
        if web.url == nil { web.load(URLRequest(url: address)) } else { web.reload() }
    }

    private func buildMenu() {
        let bar = NSMenu()
        func menu(_ title: String, _ items: [(String, Selector?, String)]) {
            let menu = NSMenu(title: title)
            for (name, action, key) in items { menu.addItem(name.isEmpty ? .separator() : NSMenuItem(title: name, action: action, keyEquivalent: key)) }
            let item = NSMenuItem()
            item.submenu = menu
            bar.addItem(item)
        }
        menu("데스크 크루", [("데스크 크루에 관하여", #selector(NSApplication.orderFrontStandardAboutPanel(_:)), ""), ("", nil, ""), ("가리기", #selector(NSApplication.hide(_:)), "h"), ("종료", #selector(NSApplication.terminate(_:)), "q")])
        menu("편집", [("실행 취소", Selector(("undo:")), "z"), ("다시 실행", Selector(("redo:")), "Z"), ("", nil, ""), ("오려두기", #selector(NSText.cut(_:)), "x"), ("복사", #selector(NSText.copy(_:)), "c"), ("붙여넣기", #selector(NSText.paste(_:)), "v"), ("모두 선택", #selector(NSText.selectAll(_:)), "a")])
        menu("보기", [("새로고침", #selector(App.reload), "r"), ("전체 화면", #selector(NSWindow.toggleFullScreen(_:)), "")])
        menu("윈도우", [("최소화", #selector(NSWindow.performMiniaturize(_:)), "m"), ("닫기", #selector(NSWindow.performClose(_:)), "w")])
        NSApp.mainMenu = bar
    }
}

let app = App()
NSApplication.shared.delegate = app
NSApplication.shared.setActivationPolicy(.regular)
NSApplication.shared.run()
