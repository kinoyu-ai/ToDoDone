import Foundation

/// Live UI WebSocket messages broadcast by `packages/server` on `/ws/ui`.
enum UiWsMessage: Decodable, Sendable {
    case snapshot(tasks: [TodooTask], runner: RunnerStatus, settings: AppSettings, orcaOverview: OrcaOverview, autonomy: AutonomyOverview?)
    case taskUpdated(task: TodooTask)
    case taskDeleted(taskId: String)
    case iterationUpdated(iteration: TodooTaskIteration)
    case taskEvent(event: TodooTaskEvent)
    case runnerStatus(runner: RunnerStatus)
    case orcaOverview(overview: OrcaOverview)
    case settingsUpdated(settings: AppSettings)
    case autonomyUpdated(autonomy: AutonomyOverview)
    case unknown(String)

    private enum CodingKeys: String, CodingKey {
        case type
        case tasks
        case runner
        case settings
        case orcaOverview
        case autonomy
        case task
        case taskId
        case iteration
        case event
        case overview
    }

    init(from decoder: Decoder) throws {
        let c = try decoder.container(keyedBy: CodingKeys.self)
        let type = try c.decode(String.self, forKey: .type)
        switch type {
        case "snapshot":
            let tasks = (try? c.decode([TodooTask].self, forKey: .tasks)) ?? []
            let runner = (try? c.decode(RunnerStatus.self, forKey: .runner)) ?? .empty
            let settings = (try? c.decode(AppSettings.self, forKey: .settings)) ?? .default
            let overview = (try? c.decode(OrcaOverview.self, forKey: .orcaOverview)) ?? .empty
            let autonomy = try? c.decode(AutonomyOverview.self, forKey: .autonomy)
            self = .snapshot(tasks: tasks, runner: runner, settings: settings, orcaOverview: overview, autonomy: autonomy)
        case "task_updated":
            self = .taskUpdated(task: try c.decode(TodooTask.self, forKey: .task))
        case "task_deleted":
            self = .taskDeleted(taskId: try c.decode(String.self, forKey: .taskId))
        case "iteration_updated":
            self = .iterationUpdated(iteration: try c.decode(TodooTaskIteration.self, forKey: .iteration))
        case "task_event":
            self = .taskEvent(event: try c.decode(TodooTaskEvent.self, forKey: .event))
        case "runner_status":
            self = .runnerStatus(runner: try c.decode(RunnerStatus.self, forKey: .runner))
        case "orca_overview":
            self = .orcaOverview(overview: try c.decode(OrcaOverview.self, forKey: .overview))
        case "settings_updated":
            self = .settingsUpdated(settings: try c.decode(AppSettings.self, forKey: .settings))
        case "autonomy_updated":
            self = .autonomyUpdated(autonomy: try c.decode(AutonomyOverview.self, forKey: .autonomy))
        default:
            self = .unknown(type)
        }
    }
}
