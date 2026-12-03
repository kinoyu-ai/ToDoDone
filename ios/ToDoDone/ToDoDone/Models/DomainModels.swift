import Foundation

// MARK: - Flexible JSON Value (for dynamic Mem0 metadata)

enum JSONValue: Codable, Hashable, Sendable {
    case string(String)
    case number(Double)
    case bool(Bool)
    case null
    case array([JSONValue])
    case object([String: JSONValue])

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        if container.decodeNil() {
            self = .null
        } else if let b = try? container.decode(Bool.self) {
            self = .bool(b)
        } else if let n = try? container.decode(Double.self) {
            self = .number(n)
        } else if let s = try? container.decode(String.self) {
            self = .string(s)
        } else if let arr = try? container.decode([JSONValue].self) {
            self = .array(arr)
        } else if let obj = try? container.decode([String: JSONValue].self) {
            self = .object(obj)
        } else {
            self = .null
        }
    }

    func encode(to encoder: Encoder) throws {
        var container = encoder.singleValueContainer()
        switch self {
        case .string(let s): try container.encode(s)
        case .number(let n): try container.encode(n)
        case .bool(let b): try container.encode(b)
        case .null: try container.encodeNil()
        case .array(let arr): try container.encode(arr)
        case .object(let obj): try container.encode(obj)
        }
    }

    var stringValue: String? {
        switch self {
        case .string(let s): return s
        case .number(let n): return n.truncatingRemainder(dividingBy: 1) == 0 ? String(Int(n)) : String(n)
        case .bool(let b): return b ? "true" : "false"
        default: return nil
        }
    }
}

// MARK: - Task Status & Core Task Models

enum TodooTaskStatus: String, Codable, Hashable, Sendable, CaseIterable {
    case draft
    case memoOnly = "memo_only"
    case queued
    case triaging
    case specifying
    case scaffolding
    case building
    case testing
    case reviewing
    case fixing
    case blocked
    case needsReview = "needs_review"
    case done
    case failed

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = (try? container.decode(String.self)) ?? "draft"
        self = TodooTaskStatus(rawValue: raw) ?? .draft
    }

    var isActive: Bool {
        switch self {
        case .queued, .triaging, .specifying, .scaffolding, .building, .testing, .reviewing, .fixing:
            return true
        default:
            return false
        }
    }

    var needsAttention: Bool {
        self == .blocked || self == .needsReview
    }
}

enum TriageAction: String, Codable, Hashable, Sendable {
    case newProject = "new_project"
    case existingProject = "existing_project"
    case replySession = "reply_session"
    case memoOnly = "memo_only"

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = (try? container.decode(String.self)) ?? "new_project"
        self = TriageAction(rawValue: raw) ?? .newProject
    }
}

struct SpecDocument: Codable, Hashable, Sendable {
    let projectSlug: String
    let title: String
    let summary: String
    let targetUsers: String
    let userScenarios: [String]
    let functionalRequirements: [String]
    let experienceNotes: [String]
    let edgeCases: [String]
    let acceptanceCriteria: [String]
}

struct TestCommandResult: Codable, Hashable, Sendable, Identifiable {
    var id: String { "\(label)-\(command)" }
    let label: String
    let command: String
    let exitCode: Int?
    let passed: Bool
    let durationMs: Double
    let stdout: String
    let stderr: String
}

struct RuntimeProbeResult: Codable, Hashable, Sendable {
    let kind: String
    let url: String?
    let httpStatus: Int?
    let browserSnapshot: String?
    let cliOutput: String?
    let notes: String
}

struct TestReport: Codable, Hashable, Sendable {
    let overallPassed: Bool
    let detectedKind: String
    let commands: [TestCommandResult]
    let runtimeProbe: RuntimeProbeResult
    let filesSummary: [String]
    let readmeExcerpt: String
    let executedAt: String
}

struct CriterionEvaluation: Codable, Hashable, Sendable, Identifiable {
    var id: String { criterion }
    let criterion: String
    let met: Bool
    let note: String
}

struct SpecFeedback: Codable, Hashable, Sendable {
    let passed: Bool
    let score: Double
    let summary: String
    let criteriaResults: [CriterionEvaluation]
    let feedbackForBuilder: String
    let userFacingNotes: String
}

struct TodooTaskIteration: Codable, Hashable, Sendable, Identifiable {
    let id: String
    let taskId: String
    let iteration: Int
    let kind: String
    let instructionSent: String
    let agentSummary: String?
    let testReport: TestReport?
    let feedback: SpecFeedback?
    let status: String
    let startedAt: String
    let finishedAt: String?
}

struct TodooTaskEvent: Codable, Hashable, Sendable, Identifiable {
    let id: Int
    let taskId: String
    let level: String
    let phase: String
    let message: String
    let createdAt: String
}

struct TodooTask: Codable, Hashable, Sendable, Identifiable {
    let id: String
    var title: String
    var memo: String
    var status: TodooTaskStatus
    var agent: String
    var maxIterations: Int
    var currentIteration: Int
    var autoStart: Bool
    var specOnly: Bool
    var projectSlug: String?
    var localPath: String?
    var githubUrl: String?
    var orcaRepoId: String?
    var orcaWorktreeId: String?
    var orcaSessionId: String?
    var orcaHandle: String?
    var orcaSurface: String?
    var specJson: SpecDocument?
    var specMarkdown: String?
    var lastError: String?
    var pendingUserFeedback: String?
    var autoWatch: Bool
    var detectAfter: String?
    var lastProcessedMemo: String?
    var triageAction: TriageAction?
    var triageReason: String?
    var targetOrcaRepoName: String?
    var createdAt: String
    var updatedAt: String
}

struct TodooTaskDetail: Codable, Hashable, Sendable, Identifiable {
    let id: String
    var title: String
    var memo: String
    var status: TodooTaskStatus
    var agent: String
    var maxIterations: Int
    var currentIteration: Int
    var autoStart: Bool
    var specOnly: Bool
    var projectSlug: String?
    var localPath: String?
    var githubUrl: String?
    var orcaRepoId: String?
    var orcaWorktreeId: String?
    var orcaSessionId: String?
    var orcaHandle: String?
    var orcaSurface: String?
    var specJson: SpecDocument?
    var specMarkdown: String?
    var lastError: String?
    var pendingUserFeedback: String?
    var autoWatch: Bool
    var detectAfter: String?
    var lastProcessedMemo: String?
    var triageAction: TriageAction?
    var triageReason: String?
    var targetOrcaRepoName: String?
    var createdAt: String
    var updatedAt: String
    var iterations: [TodooTaskIteration]
    var events: [TodooTaskEvent]

    mutating func merge(task: TodooTask) {
        title = task.title
        memo = task.memo
        status = task.status
        agent = task.agent
        maxIterations = task.maxIterations
        currentIteration = task.currentIteration
        autoStart = task.autoStart
        specOnly = task.specOnly
        projectSlug = task.projectSlug
        localPath = task.localPath
        githubUrl = task.githubUrl
        orcaRepoId = task.orcaRepoId
        orcaWorktreeId = task.orcaWorktreeId
        orcaSessionId = task.orcaSessionId
        orcaHandle = task.orcaHandle
        orcaSurface = task.orcaSurface
        specJson = task.specJson
        specMarkdown = task.specMarkdown
        lastError = task.lastError
        pendingUserFeedback = task.pendingUserFeedback
        autoWatch = task.autoWatch
        detectAfter = task.detectAfter
        lastProcessedMemo = task.lastProcessedMemo
        triageAction = task.triageAction
        triageReason = task.triageReason
        targetOrcaRepoName = task.targetOrcaRepoName
        createdAt = task.createdAt
        updatedAt = task.updatedAt
    }
}

struct CreateTaskPayload: Encodable, Sendable {
    var title: String?
    var memo: String
    var agent: String?
    var maxIterations: Int?
    var autoStart: Bool?
    var autoWatch: Bool?
    var specOnly: Bool?
    var projectMode: String? // "new" | "existing"
    var newProjectName: String?
    var targetOrcaRepoId: String?
    var targetOrcaWorktreeId: String?
    var targetOrcaRepoName: String?
    var targetLocalPath: String?
}

// MARK: - Runner & Settings

struct InstalledAgentInfo: Codable, Hashable, Sendable, Identifiable {
    let id: String
    let label: String
    let isDefault: Bool?
}

struct RunnerStatus: Codable, Hashable, Sendable {
    var connected: Bool
    var runnerId: String?
    var hostname: String?
    var platform: String?
    var orcaReady: Bool
    var ghReady: Bool
    var installedAgents: [InstalledAgentInfo]
    var activeTaskId: String?
    var lastHeartbeatAt: String?

    static let empty = RunnerStatus(
        connected: false,
        runnerId: nil,
        hostname: nil,
        platform: nil,
        orcaReady: false,
        ghReady: false,
        installedAgents: [],
        activeTaskId: nil,
        lastHeartbeatAt: nil
    )
}

enum LlmExecutionNode: String, Codable, Hashable, Sendable, CaseIterable {
    case server
    case runner

    var label: String {
        switch self {
        case .server: return "intel-server 側"
        case .runner: return "TUF01 Runner 側"
        }
    }
}

struct AppSettings: Codable, Hashable, Sendable {
    var llmBaseUrl: String
    var llmApiKey: String
    var llmModel: String
    var llmExecutionNode: LlmExecutionNode
    var llmTemperature: Double
    var projectsRootDir: String
    var githubAutoCreate: Bool
    var githubVisibility: String
    var defaultAgent: String
    var defaultMaxIterations: Int
    var agentTimeoutMinutes: Int
    var testTimeoutSeconds: Int
    var autoStartLmStudio: Bool
    var autoDetectEnabled: Bool
    var autoDetectDelaySeconds: Int
    var mem0Enabled: Bool
    var mem0BaseUrl: String
    var mem0ApiKey: String
    var mem0UserId: String
    var mem0MaxResults: Int
    var autoDistillEnabled: Bool
    var autoProposeEnabled: Bool
    var proposeOnlyMajorIssues: Bool
    var autoSelectOptionsEnabled: Bool
    var autoExecuteProposalsEnabled: Bool
    var autoProposeIntervalMinutes: Int
    var stopWhenCompleted: Bool

    static let `default` = AppSettings(
        llmBaseUrl: "http://127.0.0.1:8083/v1",
        llmApiKey: "",
        llmModel: "inkling-2-mini",
        llmExecutionNode: .server,
        llmTemperature: 0.3,
        projectsRootDir: "D:\\AI\\Projects",
        githubAutoCreate: true,
        githubVisibility: "private",
        defaultAgent: "antigravity",
        defaultMaxIterations: 3,
        agentTimeoutMinutes: 25,
        testTimeoutSeconds: 120,
        autoStartLmStudio: true,
        autoDetectEnabled: true,
        autoDetectDelaySeconds: 4,
        mem0Enabled: true,
        mem0BaseUrl: "http://127.0.0.1:3771",
        mem0ApiKey: "",
        mem0UserId: "default",
        mem0MaxResults: 6,
        autoDistillEnabled: true,
        autoProposeEnabled: true,
        proposeOnlyMajorIssues: true,
        autoSelectOptionsEnabled: true,
        autoExecuteProposalsEnabled: false,
        autoProposeIntervalMinutes: 60,
        stopWhenCompleted: true
    )

    init(
        llmBaseUrl: String,
        llmApiKey: String,
        llmModel: String,
        llmExecutionNode: LlmExecutionNode,
        llmTemperature: Double,
        projectsRootDir: String,
        githubAutoCreate: Bool,
        githubVisibility: String,
        defaultAgent: String,
        defaultMaxIterations: Int,
        agentTimeoutMinutes: Int,
        testTimeoutSeconds: Int,
        autoStartLmStudio: Bool,
        autoDetectEnabled: Bool,
        autoDetectDelaySeconds: Int,
        mem0Enabled: Bool,
        mem0BaseUrl: String,
        mem0ApiKey: String,
        mem0UserId: String,
        mem0MaxResults: Int,
        autoDistillEnabled: Bool = true,
        autoProposeEnabled: Bool = true,
        proposeOnlyMajorIssues: Bool = true,
        autoSelectOptionsEnabled: Bool = true,
        autoExecuteProposalsEnabled: Bool = false,
        autoProposeIntervalMinutes: Int = 60,
        stopWhenCompleted: Bool = true
    ) {
        self.llmBaseUrl = llmBaseUrl
        self.llmApiKey = llmApiKey
        self.llmModel = llmModel
        self.llmExecutionNode = llmExecutionNode
        self.llmTemperature = llmTemperature
        self.projectsRootDir = projectsRootDir
        self.githubAutoCreate = githubAutoCreate
        self.githubVisibility = githubVisibility
        self.defaultAgent = defaultAgent
        self.defaultMaxIterations = defaultMaxIterations
        self.agentTimeoutMinutes = agentTimeoutMinutes
        self.testTimeoutSeconds = testTimeoutSeconds
        self.autoStartLmStudio = autoStartLmStudio
        self.autoDetectEnabled = autoDetectEnabled
        self.autoDetectDelaySeconds = autoDetectDelaySeconds
        self.mem0Enabled = mem0Enabled
        self.mem0BaseUrl = mem0BaseUrl
        self.mem0ApiKey = mem0ApiKey
        self.mem0UserId = mem0UserId
        self.mem0MaxResults = mem0MaxResults
        self.autoDistillEnabled = autoDistillEnabled
        self.autoProposeEnabled = autoProposeEnabled
        self.proposeOnlyMajorIssues = proposeOnlyMajorIssues
        self.autoSelectOptionsEnabled = autoSelectOptionsEnabled
        self.autoExecuteProposalsEnabled = autoExecuteProposalsEnabled
        self.autoProposeIntervalMinutes = autoProposeIntervalMinutes
        self.stopWhenCompleted = stopWhenCompleted
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let d = AppSettings.default
        llmBaseUrl = (try? c.decode(String.self, forKey: .llmBaseUrl)) ?? d.llmBaseUrl
        llmApiKey = (try? c.decode(String.self, forKey: .llmApiKey)) ?? d.llmApiKey
        llmModel = (try? c.decode(String.self, forKey: .llmModel)) ?? d.llmModel
        llmExecutionNode = (try? c.decode(LlmExecutionNode.self, forKey: .llmExecutionNode)) ?? d.llmExecutionNode
        llmTemperature = (try? c.decode(Double.self, forKey: .llmTemperature)) ?? d.llmTemperature
        projectsRootDir = (try? c.decode(String.self, forKey: .projectsRootDir)) ?? d.projectsRootDir
        githubAutoCreate = (try? c.decode(Bool.self, forKey: .githubAutoCreate)) ?? d.githubAutoCreate
        githubVisibility = (try? c.decode(String.self, forKey: .githubVisibility)) ?? d.githubVisibility
        defaultAgent = (try? c.decode(String.self, forKey: .defaultAgent)) ?? d.defaultAgent
        defaultMaxIterations = (try? c.decode(Int.self, forKey: .defaultMaxIterations)) ?? d.defaultMaxIterations
        agentTimeoutMinutes = (try? c.decode(Int.self, forKey: .agentTimeoutMinutes)) ?? d.agentTimeoutMinutes
        testTimeoutSeconds = (try? c.decode(Int.self, forKey: .testTimeoutSeconds)) ?? d.testTimeoutSeconds
        autoStartLmStudio = (try? c.decode(Bool.self, forKey: .autoStartLmStudio)) ?? d.autoStartLmStudio
        autoDetectEnabled = (try? c.decode(Bool.self, forKey: .autoDetectEnabled)) ?? d.autoDetectEnabled
        autoDetectDelaySeconds = (try? c.decode(Int.self, forKey: .autoDetectDelaySeconds)) ?? d.autoDetectDelaySeconds
        mem0Enabled = (try? c.decode(Bool.self, forKey: .mem0Enabled)) ?? d.mem0Enabled
        mem0BaseUrl = (try? c.decode(String.self, forKey: .mem0BaseUrl)) ?? d.mem0BaseUrl
        mem0ApiKey = (try? c.decode(String.self, forKey: .mem0ApiKey)) ?? d.mem0ApiKey
        mem0UserId = (try? c.decode(String.self, forKey: .mem0UserId)) ?? d.mem0UserId
        mem0MaxResults = (try? c.decode(Int.self, forKey: .mem0MaxResults)) ?? d.mem0MaxResults
        autoDistillEnabled = (try? c.decode(Bool.self, forKey: .autoDistillEnabled)) ?? d.autoDistillEnabled
        autoProposeEnabled = (try? c.decode(Bool.self, forKey: .autoProposeEnabled)) ?? d.autoProposeEnabled
        proposeOnlyMajorIssues = (try? c.decode(Bool.self, forKey: .proposeOnlyMajorIssues)) ?? d.proposeOnlyMajorIssues
        autoSelectOptionsEnabled = (try? c.decode(Bool.self, forKey: .autoSelectOptionsEnabled)) ?? d.autoSelectOptionsEnabled
        autoExecuteProposalsEnabled = (try? c.decode(Bool.self, forKey: .autoExecuteProposalsEnabled)) ?? d.autoExecuteProposalsEnabled
        autoProposeIntervalMinutes = (try? c.decode(Int.self, forKey: .autoProposeIntervalMinutes)) ?? d.autoProposeIntervalMinutes
        stopWhenCompleted = (try? c.decode(Bool.self, forKey: .stopWhenCompleted)) ?? d.stopWhenCompleted
    }
}

struct LlmModelInfo: Codable, Hashable, Sendable, Identifiable {
    let id: String
    let ownedBy: String?
}

struct LlmTestResult: Codable, Hashable, Sendable {
    let ok: Bool
    let node: String
    let baseUrl: String
    let model: String
    let latencyMs: Double
    let replyPreview: String?
    let error: String?
}

// MARK: - Mem0 Models

struct Mem0MemoryItem: Codable, Hashable, Sendable, Identifiable {
    let id: String
    let memory: String
    let score: Double?
    let userId: String?
    let agentId: String?
    let metadata: [String: JSONValue]?
    let createdAt: String?
    let updatedAt: String?

    var projectName: String? {
        metadata?["project"]?.stringValue
    }

    var sourceLabel: String? {
        guard let raw = metadata?["source"]?.stringValue else { return nil }
        switch raw {
        case "manual": return "手動追加"
        case "memo": return "メモ学習"
        case "reply", "human_reply": return "回答学習"
        case "autotest", "auto_test": return "テスト知見"
        case "distilled_conversation": return "対話蒸留"
        default: return raw
        }
    }

    var categoryLabel: String? {
        guard let raw = metadata?["category"]?.stringValue else { return nil }
        switch raw {
        case "preference": return "好み・方針"
        case "environment": return "環境・構成"
        case "project_context": return "プロジェクト"
        case "decision_pattern": return "判断傾向"
        case "pain_point": return "改善課題"
        default: return raw
        }
    }
}

struct Mem0HealthStatus: Codable, Hashable, Sendable {
    let ok: Bool
    let enabled: Bool
    let provider: String
    let baseUrl: String
    let embedderModel: String?
    let llmModel: String?
    let totalMemories: Int
    let error: String?
}

// MARK: - Orca Projects, Human Actions & Auto-Test Models

struct ExtractedQuestionOption: Codable, Hashable, Sendable, Identifiable {
    var id: String { "\(label)-\(value)" }
    let label: String
    let value: String
    let recommended: Bool?
}

struct ExtractedQuestion: Codable, Hashable, Sendable {
    let summary: String
    let options: [ExtractedQuestionOption]
}

enum HumanActionKind: String, Codable, Hashable, Sendable {
    case none
    case question
    case deviceAction = "device_action"
    case approval
    case review

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = (try? container.decode(String.self)) ?? "question"
        self = HumanActionKind(rawValue: raw) ?? .question
    }

    var label: String {
        switch self {
        case .deviceAction: return "PC・デバイス操作"
        case .question: return "質問への回答"
        case .approval: return "実行の確認・許可"
        case .review: return "仕上がり確認"
        case .none: return "確認事項"
        }
    }

    var symbolName: String {
        switch self {
        case .deviceAction: return "laptopcomputer.and.iphone"
        case .question: return "questionmark.bubble.fill"
        case .approval: return "checkmark.seal.fill"
        case .review: return "eye.fill"
        case .none: return "info.circle.fill"
        }
    }
}

struct HumanActionStep: Codable, Hashable, Sendable, Identifiable {
    var id: String { "\(target ?? "")-\(instruction)" }
    let target: String?
    let instruction: String
}

struct ExtractedCommand: Codable, Hashable, Sendable, Identifiable {
    let id: String
    let label: String
    let command: String
    let shell: String?
    let dangerous: Bool?
    let description: String?
}

struct CommandExecutionResult: Codable, Hashable, Sendable {
    let command: String
    let cwd: String
    let shell: String
    let exitCode: Int?
    let passed: Bool
    let timedOut: Bool
    let durationMs: Double
    let stdout: String
    let stderr: String
    let executedAt: String
}

struct CommandExecutionEnvelope: Codable, Sendable {
    let ok: Bool
    let result: CommandExecutionResult
}

struct HumanActionPlan: Codable, Hashable, Sendable {
    let needsHumanAction: Bool
    let completed: Bool?
    let kind: HumanActionKind
    let headline: String
    let summary: String
    let steps: [HumanActionStep]
    let commands: [ExtractedCommand]?
    let options: [ExtractedQuestionOption]
    let source: String
    let model: String?
    let messageHash: String
    let analyzedAt: String
}

enum AutoTestStatus: String, Codable, Hashable, Sendable {
    case idle
    case judging
    case skipped
    case running
    case passed
    case bugFound = "bug_found"
    case error

    init(from decoder: Decoder) throws {
        let container = try decoder.singleValueContainer()
        let raw = (try? container.decode(String.self)) ?? "idle"
        self = AutoTestStatus(rawValue: raw) ?? .idle
    }
}

struct AutoTestBugItem: Codable, Hashable, Sendable, Identifiable {
    var id: String { "\(title)-\(detail.prefix(32))" }
    let title: String
    let detail: String
}

struct AutoTestResult: Codable, Hashable, Sendable {
    let status: AutoTestStatus
    let canAutoTest: Bool
    let judgmentReason: String
    let summary: String
    let bugs: [AutoTestBugItem]
    let reportForOrca: String?
    let reportedToOrca: Bool
    let reportRound: Int
    let commandSummary: [String]
    let model: String?
    let messageHash: String
    let updatedAt: String
}

struct OrcaAgentSummary: Codable, Hashable, Sendable, Identifiable {
    var id: String { orcaSessionId }
    let orcaSessionId: String
    let kind: String
    let agent: String
    let state: String
    let worktreeId: String
    let repoId: String
    let repo: String
    let workspace: String
    let title: String
    let lastPrompt: String?
    let lastAssistantMessage: String?
    let replyTarget: String?
    let canReply: Bool
    let needsAttention: Bool
    let attentionReason: String?
    let extractedQuestion: ExtractedQuestion?
    let humanAction: HumanActionPlan?
    let autoTest: AutoTestResult?
    let commands: [ExtractedCommand]?
    let unread: Bool
    let updatedAt: Double // epoch ms
}

struct OrcaWorktreeSummary: Codable, Hashable, Sendable, Identifiable {
    var id: String { worktreeId }
    let worktreeId: String
    let repoId: String
    let repo: String
    let path: String
    let branch: String?
    let displayName: String
    let workspaceStatus: String
    let comment: String
    let isMainWorktree: Bool
    let isActive: Bool
    let unread: Bool
    let lastActivityAt: Double // epoch ms
    let agents: [OrcaAgentSummary]
}

struct OrcaProjectSummary: Codable, Hashable, Sendable, Identifiable {
    var id: String { repoId }
    let repoId: String
    let name: String
    let path: String
    let kind: String
    let description: String?
    let remoteUrl: String?
    let worktrees: [OrcaWorktreeSummary]
    let activeAgentCount: Int
    let attentionCount: Int
    let totalAgentCount: Int
    let lastActivityAt: Double // epoch ms
}

struct OrcaInboxQuestion: Codable, Hashable, Sendable, Identifiable {
    let id: String
    let type: String
    let subject: String
    let body: String
    let from: String?
    let to: String?
    let createdAt: String
}

struct OrcaOverview: Codable, Hashable, Sendable {
    var projects: [OrcaProjectSummary]
    var inboxQuestions: [OrcaInboxQuestion]
    var totalProjects: Int
    var activeAgents: Int
    var attentionCount: Int
    var updatedAt: String?

    static let empty = OrcaOverview(
        projects: [],
        inboxQuestions: [],
        totalProjects: 0,
        activeAgents: 0,
        attentionCount: 0,
        updatedAt: nil
    )
}

struct OrcaTranscriptEntry: Codable, Hashable, Sendable, Identifiable {
    var id: Int { index }
    let index: Int
    let kind: String
    let role: String?
    let text: String?
    let toolName: String?
    let toolState: String?
}

struct OrcaSessionTranscript: Codable, Hashable, Sendable {
    let orcaSessionId: String
    let kind: String
    let agent: String
    let state: String
    let worktreeId: String?
    let repo: String?
    let workspace: String?
    let title: String?
    let replyTarget: String?
    let canReply: Bool
    let extractedQuestion: ExtractedQuestion?
    let humanAction: HumanActionPlan?
    let autoTest: AutoTestResult?
    let commands: [ExtractedCommand]?
    let entries: [OrcaTranscriptEntry]
    let limited: Bool
    let updatedAt: Double?
}

struct OrcaSendMessageResult: Codable, Hashable, Sendable {
    let ok: Bool
    let messageId: String?
    let warnings: [String]
    let detail: String?

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        ok = (try? c.decode(Bool.self, forKey: .ok)) ?? false
        messageId = try? c.decode(String.self, forKey: .messageId)
        warnings = (try? c.decode([String].self, forKey: .warnings)) ?? []
        detail = try? c.decode(String.self, forKey: .detail)
    }
}

struct OrcaLaunchInfo: Codable, Hashable, Sendable {
    let surface: String
    let handle: String
    let sessionId: String?
}

// MARK: - API Response Envelopes

struct HealthResponse: Codable, Sendable {
    let ok: Bool
    let runnerConnected: Bool
    let runner: RunnerStatus
    let time: String
}

struct BootstrapResponse: Codable, Sendable {
    let tasks: [TodooTask]
    let runner: RunnerStatus
    let settings: AppSettings
    let orcaOverview: OrcaOverview
    let autonomy: AutonomyOverview?
    let time: String?
}

// MARK: - Autonomy: Distillation, Improvement Proposals & Auto Option Selection

struct DistilledMemoryFact: Codable, Hashable, Sendable, Identifiable {
    var id: String { "\(project)-\(memory.prefix(32))" }
    let memory: String
    let category: String
    let project: String
    let confidence: Int
}

struct DistillationStatus: Codable, Hashable, Sendable {
    var running: Bool
    var lastRunAt: String?
    var lastTrigger: String?
    var totalScanned: Int
    var processedCount: Int
    var skippedAlreadyDistilled: Int
    var memoriesAdded: Int
    var memoriesDeduplicated: Int
    var errorCount: Int
    var lastError: String?
    var recentFacts: [DistilledMemoryFact]

    static let empty = DistillationStatus(
        running: false,
        lastRunAt: nil,
        lastTrigger: nil,
        totalScanned: 0,
        processedCount: 0,
        skippedAlreadyDistilled: 0,
        memoriesAdded: 0,
        memoriesDeduplicated: 0,
        errorCount: 0,
        lastError: nil,
        recentFacts: []
    )
}

struct ImprovementProposalOption: Codable, Hashable, Sendable, Identifiable {
    let id: String
    let label: String
    let summary: String
    let pros: String
    let cons: String
    let specInstruction: String
}

struct ProposalEffectivenessEvaluation: Codable, Hashable, Sendable {
    let grade: String // "high" | "medium" | "low" | "unevaluated"
    let priorityTier: String // "high" | "medium" | "low" | "demoted"
    let score: Int?
    let evaluatedSamples: Int
    let executionSuccessRate: Int?
    let observedPassRate: Int?
    let demoted: Bool
    let basis: [String]
    let updatedAt: String

    var badgeLabel: String {
        switch grade {
        case "high":
            return score.map { "高優先 · 高効果 (\($0)点)" } ?? "高優先 · 高効果"
        case "medium":
            return score.map { "標準優先 · 中効果 (\($0)点)" } ?? "標準優先 · 中効果"
        case "low":
            return score.map { "自動降格 · 低効果 (\($0)点)" } ?? "自動降格 · 低効果"
        default:
            return "低優先 · 未評価"
        }
    }
}

struct ImprovementProposal: Codable, Hashable, Sendable, Identifiable {
    let id: String
    let projectName: String
    let repoId: String?
    let worktreeId: String?
    let orcaSessionId: String?
    let title: String
    let category: String
    let severity: String?
    let issueEvidence: String?
    let problem: String
    let memoryBasis: [String]
    let options: [ImprovementProposalOption]
    let selectedOptionId: String?
    let selectedBy: String?
    let selectionReason: String?
    let selectionConfidence: Int?
    let selectionMemoryBasis: [String]
    let status: String
    let linkedTaskId: String?
    let executionSummary: String?
    let effectiveness: ProposalEffectivenessEvaluation?
    let model: String?
    let createdAt: String
    let updatedAt: String

    var selectedOption: ImprovementProposalOption? {
        options.first { $0.id == selectedOptionId }
    }

    var severityLabel: String? {
        switch severity {
        case "critical": return "致命的"
        case "major": return "重大"
        default: return nil
        }
    }

    var categoryLabel: String {
        switch category {
        case "ux": return "体験・UI"
        case "automation": return "自動化"
        case "reliability": return "安定性"
        case "workflow": return "運用効率"
        case "feature": return "新機能"
        default: return category
        }
    }

    var statusLabel: String {
        switch status {
        case "applied": return "反映済"
        case "executing": return "Orca実行中"
        case "failed": return "実行エラー"
        case "dismissed": return "却下済"
        case "selected": return selectedBy == "user" ? "手動選択済" : "AI自動選択済"
        default: return "提案中"
        }
    }
}

struct AutoDecisionRecord: Codable, Hashable, Sendable, Identifiable {
    let id: String
    let sessionId: String
    let projectName: String
    let sessionTitle: String?
    let questionHeadline: String
    let questionSummary: String
    let actionKind: HumanActionKind
    let options: [ExtractedQuestionOption]
    let selectedOptionIndex: Int?
    let selectedLabel: String?
    let selectedValue: String?
    let reason: String
    let confidence: Int
    let memoryBasis: [String]
    let status: String
    let sentToOrca: Bool
    let error: String?
    let model: String?
    let messageHash: String
    let createdAt: String

    var statusLabel: String {
        switch status {
        case "completed_no_action": return "完了判断 · 何もしない"
        case "auto_sent": return "自動選択 · Orca送信済"
        case "skipped_unsafe": return "手動操作が必要"
        case "failed": return "送信エラー"
        default: return "Mem0 自動選択候補"
        }
    }
}

struct AutonomyOverview: Codable, Hashable, Sendable {
    var distillation: DistillationStatus
    var generatingProposals: Bool
    var lastProposalRunAt: String?
    var lastProposalNote: String?
    var lastProposalError: String?
    var proposals: [ImprovementProposal]
    var autoDecisions: [AutoDecisionRecord]

    static let empty = AutonomyOverview(
        distillation: .empty,
        generatingProposals: false,
        lastProposalRunAt: nil,
        lastProposalNote: nil,
        lastProposalError: nil,
        proposals: [],
        autoDecisions: []
    )
}

struct AutonomyEnvelope: Codable, Sendable {
    let autonomy: AutonomyOverview
}

struct ProposalExecuteResponse: Codable, Sendable {
    let ok: Bool
    let proposal: ImprovementProposal
    let task: TodooTask
    let autonomy: AutonomyOverview
}

struct AutoSelectResponse: Codable, Sendable {
    let ok: Bool
    let decision: AutoDecisionRecord?
    let autonomy: AutonomyOverview
    let overview: OrcaOverview
}

struct TaskEnvelope: Codable, Sendable {
    let task: TodooTask
}

struct TaskDetailEnvelope: Codable, Sendable {
    let task: TodooTaskDetail
}

struct TaskDismissResponse: Codable, Sendable {
    let task: TodooTask
    let overview: OrcaOverview
}

struct SettingsEnvelope: Codable, Sendable {
    let settings: AppSettings
}

struct OverviewEnvelope: Codable, Sendable {
    let overview: OrcaOverview
}

struct TranscriptEnvelope: Codable, Sendable {
    let transcript: OrcaSessionTranscript
}

struct HumanActionEnvelope: Codable, Sendable {
    let humanAction: HumanActionPlan?
}

struct AutoTestEnvelope: Codable, Sendable {
    let autoTest: AutoTestResult
    let overview: OrcaOverview
}

struct OkOverviewResponse: Codable, Sendable {
    let ok: Bool
    let overview: OrcaOverview
}

struct SendResultEnvelope: Codable, Sendable {
    let result: OrcaSendMessageResult
}

struct LaunchEnvelope: Codable, Sendable {
    let launch: OrcaLaunchInfo
}

struct ModelsResponse: Codable, Sendable {
    let models: [LlmModelInfo]
    let node: String
}

struct LlmTestEnvelope: Codable, Sendable {
    let result: LlmTestResult
}

struct Mem0HealthEnvelope: Codable, Sendable {
    let health: Mem0HealthStatus
}

struct Mem0ListResponse: Codable, Sendable {
    let health: Mem0HealthStatus
    let memories: [Mem0MemoryItem]
}

struct Mem0AddResponse: Codable, Sendable {
    let ok: Bool
    let results: [Mem0MemoryItem]
    let health: Mem0HealthStatus
}

struct Mem0DeleteResponse: Codable, Sendable {
    let ok: Bool
    let health: Mem0HealthStatus
}

struct RunnerRefreshResponse: Codable, Sendable {
    let ok: Bool
    let runner: RunnerStatus
    let orcaOverview: OrcaOverview?
}
