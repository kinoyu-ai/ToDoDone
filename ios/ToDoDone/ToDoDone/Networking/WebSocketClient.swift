import Foundation

/// Live `/ws/ui` WebSocket stream with automatic reconnect and clean lifecycle teardown.
@MainActor
final class LiveWebSocketClient {
    var onConnectionChanged: ((Bool) -> Void)?
    var onMessage: ((UiWsMessage) -> Void)?

    private var url: URL?
    private var socketTask: URLSessionWebSocketTask?
    private var receiveTask: Task<Void, Never>?
    private var reconnectTask: Task<Void, Never>?
    private var isStopped = true
    private var attemptCount = 0

    private let session: URLSession = {
        let config = URLSessionConfiguration.default
        config.waitsForConnectivity = false
        return URLSession(configuration: config)
    }()

    private let decoder = JSONDecoder()

    func start(url: URL) {
        stop()
        self.url = url
        self.isStopped = false
        self.attemptCount = 0
        openSocket()
    }

    func stop() {
        isStopped = true
        reconnectTask?.cancel()
        reconnectTask = nil
        receiveTask?.cancel()
        receiveTask = nil
        socketTask?.cancel(with: .goingAway, reason: nil)
        socketTask = nil
        onConnectionChanged?(false)
    }

    private func openSocket() {
        guard !isStopped, let url else { return }

        receiveTask?.cancel()
        socketTask?.cancel(with: .goingAway, reason: nil)

        var req = URLRequest(url: url)
        req.timeoutInterval = 15
        let task = session.webSocketTask(with: req)
        self.socketTask = task
        task.resume()

        receiveTask = Task { [weak self] in
            await self?.receiveLoop(task: task)
        }
    }

    private func receiveLoop(task: URLSessionWebSocketTask) async {
        var announcedConnected = false

        while !Task.isCancelled && !isStopped {
            do {
                let message = try await task.receive()
                if !announcedConnected {
                    announcedConnected = true
                    attemptCount = 0
                    onConnectionChanged?(true)
                }

                switch message {
                case .string(let text):
                    if let data = text.data(using: .utf8),
                       let decoded = try? decoder.decode(UiWsMessage.self, from: data) {
                        onMessage?(decoded)
                    }
                case .data(let data):
                    if let decoded = try? decoder.decode(UiWsMessage.self, from: data) {
                        onMessage?(decoded)
                    }
                @unknown default:
                    break
                }
            } catch {
                break
            }
        }

        if !isStopped {
            onConnectionChanged?(false)
            scheduleReconnect()
        }
    }

    private func scheduleReconnect() {
        guard !isStopped else { return }
        reconnectTask?.cancel()
        attemptCount += 1
        let delaySeconds = min(12.0, 1.5 * Double(attemptCount))
        reconnectTask = Task { [weak self] in
            try? await Task.sleep(nanoseconds: UInt64(delaySeconds * 1_000_000_000))
            guard !Task.isCancelled else { return }
            self?.openSocket()
        }
    }
}
