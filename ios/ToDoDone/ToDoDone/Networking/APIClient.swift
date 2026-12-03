import Foundation

enum TodooAPIError: LocalizedError, Sendable {
    case invalidURL(String)
    case httpError(statusCode: Int, message: String)
    case decodingError(String)
    case networkError(String)

    var errorDescription: String? {
        switch self {
        case .invalidURL(let url):
            return "サーバー URL が無効です: \(url)"
        case .httpError(_, let message):
            return message
        case .decodingError(let detail):
            return "データの読み込みに失敗しました: \(detail)"
        case .networkError(let detail):
            return "サーバーに接続できません: \(detail)"
        }
    }
}

private struct ServerErrorPayload: Decodable {
    let error: String?
}

private struct EmptyBody: Encodable {}

private struct OkResponse: Decodable {
    let ok: Bool
}

/// Async REST client speaking 1:1 with `packages/server` (`/api/*`).
actor APIClient {
    private var baseURLString: String
    private let session: URLSession
    private let decoder: JSONDecoder
    private let encoder: JSONEncoder

    private static let pathSegmentAllowed: CharacterSet = {
        var set = CharacterSet.urlPathAllowed
        set.remove(charactersIn: "/?&=#+%")
        return set
    }()

    init(baseURLString: String = ServerConfiguration.defaultConfig.activeURLString) {
        self.baseURLString = ServerConfiguration.normalizeURLString(baseURLString)
        let config = URLSessionConfiguration.default
        config.timeoutIntervalForRequest = 30
        config.timeoutIntervalForResource = 65
        config.waitsForConnectivity = false
        self.session = URLSession(configuration: config)
        self.decoder = JSONDecoder()
        self.encoder = JSONEncoder()
    }

    func setBaseURL(_ raw: String) {
        self.baseURLString = ServerConfiguration.normalizeURLString(raw)
    }

    func currentBaseURL() -> String {
        baseURLString
    }

    // MARK: - Health & Bootstrap

    func checkHealth(overrideBaseURL: String? = nil, timeout: TimeInterval = 5) async throws -> (HealthResponse, Int) {
        let start = Date()
        let res: HealthResponse = try await request(
            path: "/api/health",
            method: "GET",
            overrideBaseURL: overrideBaseURL,
            timeout: timeout
        )
        let ms = Int(Date().timeIntervalSince(start) * 1000)
        return (res, ms)
    }

    func bootstrap(timeout: TimeInterval = 12) async throws -> BootstrapResponse {
        try await request(path: "/api/bootstrap", method: "GET", timeout: timeout)
    }

    // MARK: - Tasks

    func getTaskDetail(id: String) async throws -> TodooTaskDetail {
        let res: TaskDetailEnvelope = try await request(path: "/api/tasks/\(encodeSegment(id))")
        return res.task
    }

    func createTask(_ payload: CreateTaskPayload) async throws -> TodooTask {
        let res: TaskEnvelope = try await request(path: "/api/tasks", method: "POST", body: payload)
        return res.task
    }

    func deleteTask(id: String) async throws {
        let _: OkResponse = try await request(path: "/api/tasks/\(encodeSegment(id))", method: "DELETE")
    }

    func startTask(id: String, specOnly: Bool = false) async throws -> TodooTask {
        struct StartBody: Encodable { let specOnly: Bool }
        let res: TaskEnvelope = try await request(
            path: "/api/tasks/\(encodeSegment(id))/start",
            method: "POST",
            body: StartBody(specOnly: specOnly)
        )
        return res.task
    }

    func generateSpecOnly(id: String) async throws -> TodooTask {
        let res: TaskEnvelope = try await request(
            path: "/api/tasks/\(encodeSegment(id))/spec",
            method: "POST",
            body: EmptyBody(),
            timeout: 60
        )
        return res.task
    }

    func sendTaskFeedback(id: String, feedback: String, extraIterations: Int = 2) async throws -> TodooTask {
        struct FeedbackBody: Encodable {
            let feedback: String
            let extraIterations: Int
        }
        let res: TaskEnvelope = try await request(
            path: "/api/tasks/\(encodeSegment(id))/feedback",
            method: "POST",
            body: FeedbackBody(feedback: feedback, extraIterations: extraIterations)
        )
        return res.task
    }

    func cancelTask(id: String) async throws -> TodooTask {
        let res: TaskEnvelope = try await request(
            path: "/api/tasks/\(encodeSegment(id))/cancel",
            method: "POST",
            body: EmptyBody()
        )
        return res.task
    }

    func markTaskDone(id: String) async throws -> TodooTask {
        let res: TaskEnvelope = try await request(
            path: "/api/tasks/\(encodeSegment(id))/done",
            method: "POST",
            body: EmptyBody()
        )
        return res.task
    }

    func dismissTaskQuestion(id: String) async throws -> TaskDismissResponse {
        try await request(
            path: "/api/tasks/\(encodeSegment(id))/dismiss",
            method: "POST",
            body: EmptyBody()
        )
    }

    // MARK: - Orca Overview, Sessions & Auto-Test

    func refreshOrcaOverview() async throws -> OrcaOverview {
        let res: OverviewEnvelope = try await request(
            path: "/api/orca/refresh",
            method: "POST",
            body: EmptyBody(),
            timeout: 30
        )
        return res.overview
    }

    func refreshRunner() async throws -> RunnerRefreshResponse {
        try await request(
            path: "/api/runner/refresh",
            method: "POST",
            body: EmptyBody(),
            timeout: 25
        )
    }

    func readOrcaSession(sessionId: String, limit: Int = 40) async throws -> OrcaSessionTranscript {
        let res: TranscriptEnvelope = try await request(
            path: "/api/orca/sessions/\(encodeSegment(sessionId))",
            queryItems: [URLQueryItem(name: "limit", value: String(limit))],
            timeout: 30
        )
        return res.transcript
    }

    func analyzeOrcaSession(sessionId: String) async throws -> HumanActionPlan? {
        let res: HumanActionEnvelope = try await request(
            path: "/api/orca/sessions/\(encodeSegment(sessionId))/analyze",
            method: "POST",
            body: EmptyBody(),
            timeout: 60
        )
        return res.humanAction
    }

    func runOrcaSessionAutoTest(sessionId: String, allowAutoReport: Bool = true) async throws -> AutoTestEnvelope {
        struct AutoTestBody: Encodable { let allowAutoReport: Bool }
        return try await request(
            path: "/api/orca/sessions/\(encodeSegment(sessionId))/autotest",
            method: "POST",
            body: AutoTestBody(allowAutoReport: allowAutoReport),
            timeout: 180
        )
    }

    func runOrcaSessionCommand(
        sessionId: String,
        command: String,
        shell: String? = nil,
        timeoutSeconds: Int? = nil
    ) async throws -> CommandExecutionResult {
        struct RunCommandBody: Encodable {
            let command: String
            let shell: String?
            let timeoutSeconds: Int?
        }
        let res: CommandExecutionEnvelope = try await request(
            path: "/api/orca/sessions/\(encodeSegment(sessionId))/run-command",
            method: "POST",
            body: RunCommandBody(command: command, shell: shell, timeoutSeconds: timeoutSeconds),
            timeout: 120
        )
        return res.result
    }

    func dismissOrcaSession(sessionId: String) async throws -> OrcaOverview {
        let res: OkOverviewResponse = try await request(
            path: "/api/orca/sessions/\(encodeSegment(sessionId))/dismiss",
            method: "POST",
            body: EmptyBody()
        )
        return res.overview
    }

    func replyOrcaSession(
        sessionId: String,
        message: String,
        target: String?,
        subject: String = "todoo iPhone からの回答"
    ) async throws -> OrcaSendMessageResult {
        struct ReplyBody: Encodable {
            let message: String
            let target: String?
            let subject: String
            let type: String
        }
        let res: SendResultEnvelope = try await request(
            path: "/api/orca/sessions/\(encodeSegment(sessionId))/reply",
            method: "POST",
            body: ReplyBody(message: message, target: target, subject: subject, type: "dispatch"),
            timeout: 35
        )
        return res.result
    }

    func replyOrcaInbox(messageId: String, message: String) async throws -> OrcaSendMessageResult {
        struct Body: Encodable { let message: String }
        let res: SendResultEnvelope = try await request(
            path: "/api/orca/inbox/\(encodeSegment(messageId))/reply",
            method: "POST",
            body: Body(message: message),
            timeout: 35
        )
        return res.result
    }

    func dismissOrcaInbox(messageId: String) async throws -> OrcaOverview {
        let res: OkOverviewResponse = try await request(
            path: "/api/orca/inbox/\(encodeSegment(messageId))/dismiss",
            method: "POST",
            body: EmptyBody()
        )
        return res.overview
    }

    func launchOrcaSession(worktreeId: String, agent: String, prompt: String) async throws -> OrcaLaunchInfo {
        struct Body: Encodable {
            let worktreeId: String
            let agent: String
            let prompt: String
        }
        let res: LaunchEnvelope = try await request(
            path: "/api/orca/worktrees/launch",
            method: "POST",
            body: Body(worktreeId: worktreeId, agent: agent, prompt: prompt),
            timeout: 50
        )
        return res.launch
    }

    // MARK: - Settings & Local LLM

    func updateSettings(_ settings: AppSettings) async throws -> AppSettings {
        let res: SettingsEnvelope = try await request(
            path: "/api/settings",
            method: "PUT",
            body: settings
        )
        return res.settings
    }

    func updateAutoDetect(enabled: Bool) async throws -> AppSettings {
        struct Patch: Encodable { let autoDetectEnabled: Bool }
        let res: SettingsEnvelope = try await request(
            path: "/api/settings",
            method: "PUT",
            body: Patch(autoDetectEnabled: enabled)
        )
        return res.settings
    }

    func fetchLlmModels(settings: AppSettings) async throws -> [LlmModelInfo] {
        let res: ModelsResponse = try await request(
            path: "/api/llm/models",
            method: "POST",
            body: settings,
            timeout: 35
        )
        return res.models
    }

    func testLlm(settings: AppSettings) async throws -> LlmTestResult {
        let res: LlmTestEnvelope = try await request(
            path: "/api/llm/test",
            method: "POST",
            body: settings,
            timeout: 50
        )
        return res.result
    }

    // MARK: - Mem0 Memory

    func getMem0Health() async throws -> Mem0HealthStatus {
        let res: Mem0HealthEnvelope = try await request(path: "/api/memories/health", timeout: 15)
        return res.health
    }

    func getMemories(query: String? = nil, limit: Int = 80) async throws -> Mem0ListResponse {
        var items = [URLQueryItem(name: "limit", value: String(limit))]
        if let q = query?.trimmingCharacters(in: .whitespacesAndNewlines), !q.isEmpty {
            items.append(URLQueryItem(name: "q", value: q))
        }
        return try await request(path: "/api/memories", queryItems: items, timeout: 25)
    }

    func addMemory(text: String, project: String?, infer: Bool) async throws -> Mem0AddResponse {
        struct AddBody: Encodable {
            let text: String
            let project: String?
            let infer: Bool
        }
        return try await request(
            path: "/api/memories",
            method: "POST",
            body: AddBody(text: text, project: project, infer: infer),
            timeout: 65
        )
    }

    func deleteMemory(id: String) async throws -> Mem0DeleteResponse {
        try await request(path: "/api/memories/\(encodeSegment(id))", method: "DELETE")
    }

    func clearMemories() async throws -> Mem0DeleteResponse {
        try await request(path: "/api/memories", method: "DELETE")
    }

    // MARK: - Autonomy: Distillation, Proposals & Auto-Select

    func getAutonomy() async throws -> AutonomyOverview {
        let res: AutonomyEnvelope = try await request(path: "/api/autonomy", timeout: 20)
        return res.autonomy
    }

    func triggerDistillation(force: Bool = false) async throws -> AutonomyOverview {
        struct Body: Encodable {
            let force: Bool
            let autoProposeAfter: Bool
            let wait: Bool
        }
        let res: AutonomyEnvelope = try await request(
            path: "/api/autonomy/distill",
            method: "POST",
            body: Body(force: force, autoProposeAfter: true, wait: false),
            timeout: 25
        )
        return res.autonomy
    }

    func generateProposals(count: Int = 3) async throws -> AutonomyOverview {
        struct Body: Encodable {
            let count: Int
            let wait: Bool
        }
        let res: AutonomyEnvelope = try await request(
            path: "/api/autonomy/propose",
            method: "POST",
            body: Body(count: count, wait: false),
            timeout: 25
        )
        return res.autonomy
    }

    func selectProposalOption(proposalId: String, optionId: String) async throws -> AutonomyOverview {
        struct Body: Encodable { let optionId: String }
        let res: AutonomyEnvelope = try await request(
            path: "/api/autonomy/proposals/\(encodeSegment(proposalId))/select",
            method: "POST",
            body: Body(optionId: optionId)
        )
        return res.autonomy
    }

    func executeProposal(proposalId: String) async throws -> ProposalExecuteResponse {
        try await request(
            path: "/api/autonomy/proposals/\(encodeSegment(proposalId))/execute",
            method: "POST",
            body: EmptyBody()
        )
    }

    func dismissProposal(proposalId: String) async throws -> AutonomyOverview {
        let res: AutonomyEnvelope = try await request(
            path: "/api/autonomy/proposals/\(encodeSegment(proposalId))/dismiss",
            method: "POST",
            body: EmptyBody()
        )
        return res.autonomy
    }

    func deleteProposal(proposalId: String) async throws -> AutonomyOverview {
        let res: AutonomyEnvelope = try await request(
            path: "/api/autonomy/proposals/\(encodeSegment(proposalId))",
            method: "DELETE"
        )
        return res.autonomy
    }

    func autoSelectOrcaSession(sessionId: String, sendNow: Bool = true) async throws -> AutoSelectResponse {
        struct Body: Encodable { let sendNow: Bool }
        return try await request(
            path: "/api/orca/sessions/\(encodeSegment(sessionId))/auto-select",
            method: "POST",
            body: Body(sendNow: sendNow),
            timeout: 65
        )
    }

    // MARK: - Core Request Engine

    private func encodeSegment(_ raw: String) -> String {
        raw.addingPercentEncoding(withAllowedCharacters: Self.pathSegmentAllowed) ?? raw
    }

    private func request<Response: Decodable>(
        path: String,
        method: String = "GET",
        queryItems: [URLQueryItem] = [],
        overrideBaseURL: String? = nil,
        timeout: TimeInterval? = nil
    ) async throws -> Response {
        try await send(
            path: path,
            method: method,
            queryItems: queryItems,
            bodyData: nil,
            overrideBaseURL: overrideBaseURL,
            timeout: timeout
        )
    }

    private func request<Body: Encodable, Response: Decodable>(
        path: String,
        method: String,
        queryItems: [URLQueryItem] = [],
        body: Body,
        overrideBaseURL: String? = nil,
        timeout: TimeInterval? = nil
    ) async throws -> Response {
        let encoded = try encoder.encode(body)
        return try await send(
            path: path,
            method: method,
            queryItems: queryItems,
            bodyData: encoded,
            overrideBaseURL: overrideBaseURL,
            timeout: timeout
        )
    }

    private func send<Response: Decodable>(
        path: String,
        method: String,
        queryItems: [URLQueryItem],
        bodyData: Data?,
        overrideBaseURL: String?,
        timeout: TimeInterval?
    ) async throws -> Response {
        let base = overrideBaseURL.map(ServerConfiguration.normalizeURLString) ?? baseURLString
        guard var components = URLComponents(string: base + path) else {
            throw TodooAPIError.invalidURL(base + path)
        }
        if !queryItems.isEmpty {
            components.queryItems = queryItems
        }
        guard let url = components.url else {
            throw TodooAPIError.invalidURL(base + path)
        }

        var req = URLRequest(url: url)
        req.httpMethod = method
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        if let bodyData {
            req.httpBody = bodyData
            req.setValue("application/json; charset=utf-8", forHTTPHeaderField: "Content-Type")
        }
        if let timeout {
            req.timeoutInterval = timeout
        }

        let data: Data
        let response: URLResponse
        do {
            (data, response) = try await session.data(for: req)
        } catch {
            throw TodooAPIError.networkError(error.localizedDescription)
        }

        guard let http = response as? HTTPURLResponse else {
            throw TodooAPIError.networkError("無効なレスポンスです")
        }

        guard (200 ..< 300).contains(http.statusCode) else {
            let serverMsg = (try? decoder.decode(ServerErrorPayload.self, from: data))?.error
            throw TodooAPIError.httpError(
                statusCode: http.statusCode,
                message: serverMsg ?? "HTTP \(http.statusCode)"
            )
        }

        do {
            return try decoder.decode(Response.self, from: data)
        } catch {
            throw TodooAPIError.decodingError(error.localizedDescription)
        }
    }
}
