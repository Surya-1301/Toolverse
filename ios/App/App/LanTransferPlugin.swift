import Foundation
import Capacitor
import Network

@objc(LanTransferPlugin)
public class LanTransferPlugin: CAPPlugin, CAPBridgedPlugin {
    public let identifier = "LanTransferPlugin"
    public let jsName = "ToolverseLanTransfer"
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "startReceiveServer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "stopReceiveServer", returnType: CAPPluginReturnPromise)
    ]

    private let queue = DispatchQueue(label: "com.toolverse.lan.server", qos: .userInitiated)
    private var listener: NWListener?
    private var expectedToken: String = ""
    private var expectedFileName: String = "toolverse-file"
    private var expectedFileSize: Int64 = 0

    @objc func startReceiveServer(_ call: CAPPluginCall) {
        let rawName = call.getString("fileName") ?? "toolverse-file"
        let fileSize = Int64(call.getInt("fileSize") ?? 0)

        guard let ip = Self.findLanIpv4Address() else {
            call.reject("No local Wi-Fi/LAN IPv4 address available")
            return
        }

        stopInternal()

        expectedFileName = Self.sanitizeFilename(rawName)
        expectedFileSize = max(0, fileSize)
        expectedToken = Self.generateToken()

        do {
            let params = NWParameters.tcp
            params.allowLocalEndpointReuse = true
            let newListener = try NWListener(using: params, on: .any)
            self.listener = newListener

            var resolved = false
            newListener.stateUpdateHandler = { [weak self] state in
                guard let self = self else { return }
                switch state {
                case .ready:
                    if !resolved, let port = newListener.port?.rawValue {
                        resolved = true
                        call.resolve([
                            "ip": ip,
                            "port": Int(port),
                            "token": self.expectedToken,
                            "url": "http://\(ip):\(port)/upload"
                        ])
                    }
                case .failed(let err):
                    if !resolved {
                        resolved = true
                        call.reject("Failed to start LAN server: \(err.localizedDescription)")
                    } else {
                        self.notifyListeners("lanError", data: ["message": err.localizedDescription])
                    }
                    self.stopInternal()
                default:
                    break
                }
            }

            newListener.newConnectionHandler = { [weak self] connection in
                self?.handleConnection(connection)
            }

            newListener.start(queue: queue)
        } catch {
            call.reject("Failed to start LAN server: \(error.localizedDescription)")
        }
    }

    @objc func stopReceiveServer(_ call: CAPPluginCall) {
        stopInternal()
        call.resolve(["stopped": true])
    }

    deinit {
        stopInternal()
    }

    private func stopInternal() {
        listener?.cancel()
        listener = nil
    }

    private func handleConnection(_ connection: NWConnection) {
        connection.start(queue: queue)

        var headerBuffer = Data()
        var headersParsed = false
        var contentLength: Int64 = -1
        var bytesReceived: Int64 = 0
        var fileHandle: FileHandle?
        var destUrl: URL?
        var finalFileName = expectedFileName
        var lastEmitTime = Date.distantPast

        func cleanupOnFailure(_ message: String, status: Int = 500) {
            try? fileHandle?.close()
            fileHandle = nil
            if let url = destUrl {
                try? FileManager.default.removeItem(at: url)
            }
            Self.sendResponse(connection, status: status, body: message)
            self.notifyListeners("lanError", data: ["message": message])
        }

        func receiveNext() {
            connection.receive(minimumIncompleteLength: 1, maximumLength: 262_144) { [weak self] data, _, isComplete, error in
                guard let self = self else { return }

                if let error = error {
                    if headersParsed {
                        cleanupOnFailure("LAN receive error: \(error.localizedDescription)")
                    } else {
                        connection.cancel()
                    }
                    return
                }

                if let chunk = data, !chunk.isEmpty {
                    if !headersParsed {
                        headerBuffer.append(chunk)
                        if let range = headerBuffer.range(of: Data("\r\n\r\n".utf8)) {
                            let headerData = headerBuffer.subdata(in: 0..<range.lowerBound)
                            let initialBody = headerBuffer.subdata(in: range.upperBound..<headerBuffer.count)
                            headerBuffer.removeAll(keepingCapacity: false)

                            guard let headerText = String(data: headerData, encoding: .isoLatin1) else {
                                Self.sendResponse(connection, status: 400, body: "Bad Request")
                                return
                            }
                            let lines = headerText.components(separatedBy: "\r\n")
                            guard let requestLine = lines.first else {
                                Self.sendResponse(connection, status: 400, body: "Bad Request")
                                return
                            }
                            let parts = requestLine.split(separator: " ")
                            guard parts.count >= 2 else {
                                Self.sendResponse(connection, status: 400, body: "Bad Request")
                                return
                            }
                            let method = String(parts[0]).uppercased()
                            let path = String(parts[1])

                            if method == "OPTIONS" {
                                Self.sendCorsPreflight(connection)
                                return
                            }

                            if method != "POST" || !path.hasPrefix("/upload") {
                                Self.sendResponse(connection, status: 404, body: "Not Found")
                                return
                            }

                            var headers: [String: String] = [:]
                            for line in lines.dropFirst() {
                                if let colon = line.firstIndex(of: ":") {
                                    let k = line[..<colon].trimmingCharacters(in: .whitespaces).lowercased()
                                    let v = line[line.index(after: colon)...].trimmingCharacters(in: .whitespaces)
                                    headers[k] = v
                                }
                            }

                            guard headers["x-lan-token"] == self.expectedToken else {
                                Self.sendResponse(connection, status: 401, body: "Unauthorized")
                                return
                            }

                            if let clStr = headers["content-length"], let cl = Int64(clStr) {
                                contentLength = cl
                            }
                            if let hdrName = headers["x-file-name"], !hdrName.isEmpty {
                                let decoded = hdrName.removingPercentEncoding ?? hdrName
                                finalFileName = Self.sanitizeFilename(decoded)
                            }

                            let docsDir = FileManager.default.urls(for: .documentDirectory, in: .userDomainMask)[0]
                            let targetUrl = Self.uniqueDestinationUrl(in: docsDir, fileName: finalFileName)
                            FileManager.default.createFile(atPath: targetUrl.path, contents: nil)
                            do {
                                fileHandle = try FileHandle(forWritingTo: targetUrl)
                                destUrl = targetUrl
                            } catch {
                                cleanupOnFailure("Could not open destination file: \(error.localizedDescription)")
                                return
                            }

                            headersParsed = true
                            if !initialBody.isEmpty {
                                fileHandle?.write(initialBody)
                                bytesReceived += Int64(initialBody.count)
                            }
                        } else if headerBuffer.count > 32_768 {
                            Self.sendResponse(connection, status: 400, body: "Headers too large")
                            return
                        }
                    } else {
                        fileHandle?.write(chunk)
                        bytesReceived += Int64(chunk.count)
                    }

                    let total = contentLength > 0 ? contentLength : self.expectedFileSize
                    let now = Date()
                    if headersParsed && now.timeIntervalSince(lastEmitTime) >= 0.2 {
                        lastEmitTime = now
                        self.notifyListeners("lanProgress", data: [
                            "bytesReceived": bytesReceived,
                            "totalBytes": total
                        ])
                    }
                }

                let finishedByLength = headersParsed && contentLength >= 0 && bytesReceived >= contentLength
                if finishedByLength || isComplete {
                    if headersParsed {
                        if contentLength > 0 && bytesReceived < contentLength {
                            cleanupOnFailure("Incomplete LAN transfer (\(bytesReceived)/\(contentLength))")
                            return
                        }
                        try? fileHandle?.synchronize()
                        try? fileHandle?.close()
                        fileHandle = nil

                        let total = contentLength > 0 ? contentLength : bytesReceived
                        self.notifyListeners("lanProgress", data: [
                            "bytesReceived": bytesReceived,
                            "totalBytes": total
                        ])
                        Self.sendResponse(connection, status: 200, body: "OK")
                        self.notifyListeners("lanComplete", data: [
                            "fileName": finalFileName,
                            "bytesReceived": bytesReceived,
                            "path": destUrl?.path ?? finalFileName
                        ])
                        self.stopInternal()
                    } else {
                        connection.cancel()
                    }
                    return
                }

                receiveNext()
            }
        }

        receiveNext()
    }

    private static func sendCorsPreflight(_ connection: NWConnection) {
        let resp =
            "HTTP/1.1 204 No Content\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Access-Control-Allow-Methods: POST, OPTIONS\r\n" +
            "Access-Control-Allow-Headers: Content-Type, X-Lan-Token, X-File-Name, X-File-Size\r\n" +
            "Access-Control-Max-Age: 86400\r\n" +
            "Connection: close\r\n\r\n"
        connection.send(content: Data(resp.utf8), completion: .contentProcessed { _ in
            connection.cancel()
        })
    }

    private static func sendResponse(_ connection: NWConnection, status: Int, body: String) {
        let reason: String
        switch status {
        case 200: reason = "OK"
        case 400: reason = "Bad Request"
        case 401: reason = "Unauthorized"
        case 404: reason = "Not Found"
        default: reason = "Error"
        }
        let bodyData = Data(body.utf8)
        let header =
            "HTTP/1.1 \(status) \(reason)\r\n" +
            "Access-Control-Allow-Origin: *\r\n" +
            "Content-Type: text/plain; charset=utf-8\r\n" +
            "Content-Length: \(bodyData.count)\r\n" +
            "Connection: close\r\n\r\n"
        var full = Data(header.utf8)
        full.append(bodyData)
        connection.send(content: full, completion: .contentProcessed { _ in
            connection.cancel()
        })
    }

    private static func uniqueDestinationUrl(in dir: URL, fileName: String) -> URL {
        let candidate = dir.appendingPathComponent(fileName)
        if !FileManager.default.fileExists(atPath: candidate.path) {
            return candidate
        }
        let ext = (fileName as NSString).pathExtension
        let stem = (fileName as NSString).deletingPathExtension
        for idx in 1...999 {
            let nextName = ext.isEmpty ? "\(stem) (\(idx))" : "\(stem) (\(idx)).\(ext)"
            let nextUrl = dir.appendingPathComponent(nextName)
            if !FileManager.default.fileExists(atPath: nextUrl.path) {
                return nextUrl
            }
        }
        return candidate
    }

    private static func findLanIpv4Address() -> String? {
        var ifaddr: UnsafeMutablePointer<ifaddrs>?
        guard getifaddrs(&ifaddr) == 0, let firstAddr = ifaddr else { return nil }
        defer { freeifaddrs(ifaddr) }

        var fallback: String?
        var ptr: UnsafeMutablePointer<ifaddrs>? = firstAddr
        while let current = ptr {
            let interface = current.pointee
            let flags = Int32(interface.ifa_flags)
            let isUp = (flags & IFF_UP) != 0
            let isLoopback = (flags & IFF_LOOPBACK) != 0

            if isUp && !isLoopback, let sa = interface.ifa_addr, sa.pointee.sa_family == UInt8(AF_INET) {
                var hostname = [CChar](repeating: 0, count: Int(NI_MAXHOST))
                if getnameinfo(sa, socklen_t(sa.pointee.sa_len), &hostname, socklen_t(hostname.count), nil, 0, NI_NUMERICHOST) == 0 {
                    let ip = String(cString: hostname)
                    let name = String(cString: interface.ifa_name)
                    if ip.hasPrefix("192.168.") || ip.hasPrefix("10.") || isPrivate172(ip) {
                        if name == "en0" || name == "en1" || name == "bridge100" {
                            return ip
                        }
                        if fallback == nil {
                            fallback = ip
                        }
                    }
                }
            }
            ptr = interface.ifa_next
        }
        return fallback
    }

    private static func isPrivate172(_ ip: String) -> Bool {
        let parts = ip.split(separator: ".")
        guard parts.count == 4, parts[0] == "172", let second = Int(parts[1]) else { return false }
        return second >= 16 && second <= 31
    }

    private static func sanitizeFilename(_ raw: String) -> String {
        let trimmed = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        if trimmed.isEmpty { return "toolverse-file" }
        let invalid = CharacterSet(charactersIn: "\\/:*?\"<>|")
        let cleaned = trimmed.components(separatedBy: invalid).joined(separator: "_")
        return cleaned.isEmpty ? "toolverse-file" : cleaned
    }

    private static func generateToken() -> String {
        let bytes = (0..<16).map { _ in UInt8.random(in: 0...255) }
        return bytes.map { String(format: "%02x", $0) }.joined()
    }
}
