import Foundation
import Capacitor
import UniformTypeIdentifiers

@objc(ShareTargetPlugin)
public class ShareTargetPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "ShareTargetPlugin"
    public let jsName = "ToolverseShareTarget"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "getPendingFiles", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "consumePendingFiles", returnType: CAPPluginReturnPromise)
    ]

    private static let lock = NSLock()
    private static var pendingFiles: [[String: Any]] = []
    private static weak var activeInstance: ShareTargetPlugin?

    override public func load() {
        super.load()
        Self.activeInstance = self
    }

    public static func handleIncomingUrls(_ urls: [URL]) {
        let fileUrls = urls.filter { $0.isFileURL }
        guard !fileUrls.isEmpty else { return }

        DispatchQueue.global(qos: .userInitiated).async {
            let inboxDir = FileManager.default.temporaryDirectory.appendingPathComponent("shared_inbox", isDirectory: true)
            try? FileManager.default.removeItem(at: inboxDir)
            try? FileManager.default.createDirectory(at: inboxDir, withIntermediateDirectories: true)

            var items: [[String: Any]] = []
            for (idx, url) in fileUrls.enumerated() {
                let accessing = url.startAccessingSecurityScopedResource()
                defer {
                    if accessing { url.stopAccessingSecurityScopedResource() }
                }

                let rawName = url.lastPathComponent.isEmpty ? "shared_file_\(idx + 1)" : url.lastPathComponent
                let safeName = rawName.replacingOccurrences(of: "[\\\\/:*?\"<>|]", with: "_", options: .regularExpression)
                let destUrl = inboxDir.appendingPathComponent("\(Int(Date().timeIntervalSince1970 * 1000))_\(idx)_\(safeName)")

                do {
                    try FileManager.default.copyItem(at: url, to: destUrl)
                    let attrs = try? FileManager.default.attributesOfItem(atPath: destUrl.path)
                    let size = (attrs?[.size] as? NSNumber)?.int64Value ?? 0
                    var mime = "application/octet-stream"
                    if let uti = UTType(filenameExtension: url.pathExtension), let preferred = uti.preferredMIMEType {
                        mime = preferred
                    }
                    items.append([
                        "name": safeName,
                        "size": size,
                        "mimeType": mime,
                        "path": destUrl.path
                    ])
                } catch {
                    // skip unreadable file
                }
            }

            guard !items.isEmpty else { return }
            lock.lock()
            pendingFiles = items
            lock.unlock()

            activeInstance?.notifyListeners("shareTargetReceived", data: ["count": items.count])
        }
    }

    @objc func getPendingFiles(_ call: CAPPluginCall) {
        Self.lock.lock()
        let copy = Self.pendingFiles
        Self.lock.unlock()
        call.resolve(["files": copy])
    }

    @objc func consumePendingFiles(_ call: CAPPluginCall) {
        Self.lock.lock()
        let copy = Self.pendingFiles
        Self.pendingFiles = []
        Self.lock.unlock()
        call.resolve(["files": copy])
    }
}
