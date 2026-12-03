import XCTest
@testable import ToDoDone

final class ToDoDoneTests: XCTestCase {
    func testATSAllowsTailscaleHTTPConnections() throws {
        // Apple's ATS specification ignores NSAllowsArbitraryLoads whenever
        // NSAllowsLocalNetworking (or *ForMedia / *InWebContent) is present,
        // and NSAllowsLocalNetworking does NOT cover Tailscale's CGNAT range
        // (100.64.0.0/10, e.g. 100.111.213.86).
        let ats = try XCTUnwrap(
            Bundle.main.object(forInfoDictionaryKey: "NSAppTransportSecurity") as? [String: Any],
            "Info.plist must declare NSAppTransportSecurity"
        )
        XCTAssertEqual(ats["NSAllowsArbitraryLoads"] as? Bool, true)
        XCTAssertNil(ats["NSAllowsLocalNetworking"], "NSAllowsLocalNetworking causes iOS to ignore NSAllowsArbitraryLoads and blocks Tailscale 100.64.0.0/10 HTTP")
        XCTAssertNil(ats["NSAllowsArbitraryLoadsInWebContent"])
        XCTAssertNil(ats["NSAllowsArbitraryLoadsForMedia"])
    }

    func testServerConfigurationWebSocketDerivation() {
        let lan = ServerConfiguration(preset: .lan, customURLString: "", autoFallback: true)
        XCTAssertEqual(lan.activeURLString, "http://192.168.1.109:3770")
        XCTAssertEqual(lan.activeWebSocketURL?.absoluteString, "ws://192.168.1.109:3770/ws/ui")
        XCTAssertEqual(lan.fallbackURLString, "http://100.111.213.86:3770")

        let customHttps = ServerConfiguration(preset: .custom, customURLString: "https://todoo.example.com/", autoFallback: false)
        XCTAssertEqual(customHttps.activeURLString, "https://todoo.example.com")
        XCTAssertEqual(customHttps.activeWebSocketURL?.absoluteString, "wss://todoo.example.com/ws/ui")
        XCTAssertNil(customHttps.fallbackURLString)
    }

    func testDecodeMem0MemoryWithMixedMetadata() throws {
        let json = """
        {
          "id": "mem-1",
          "memory": "User prefers a simple one-handed iPhone UI",
          "score": 0.78,
          "userId": "default",
          "agentId": null,
          "metadata": {
            "source": "manual",
            "project": "ToDoDone",
            "priority": 1,
            "verified": true
          },
          "createdAt": "2026-12-01T13:58:03.932255+00:00",
          "updatedAt": "2026-12-01T13:58:03.932255+00:00"
        }
        """.data(using: .utf8)!

        let decoded = try JSONDecoder().decode(Mem0MemoryItem.self, from: json)
        XCTAssertEqual(decoded.id, "mem-1")
        XCTAssertEqual(decoded.projectName, "ToDoDone")
        XCTAssertEqual(decoded.sourceLabel, "手動追加")
        XCTAssertEqual(decoded.score ?? 0, 0.78, accuracy: 0.001)
    }

    func testDecodeWebSocketSnapshotAndBoardPrioritization() throws {
        let json = """
        {
          "type": "snapshot",
          "tasks": [
            {
              "id": "t-done",
              "title": "完了タスク",
              "memo": "完了済み",
              "status": "done",
              "agent": "antigravity",
              "maxIterations": 3,
              "currentIteration": 1,
              "autoStart": false,
              "specOnly": false,
              "autoWatch": true,
              "createdAt": "2026-12-01T10:00:00.000Z",
              "updatedAt": "2026-12-01T10:00:00.000Z"
            },
            {
              "id": "t-ask",
              "title": "質問中タスク",
              "memo": "確認が必要",
              "status": "blocked",
              "agent": "antigravity",
              "maxIterations": 3,
              "currentIteration": 1,
              "autoStart": false,
              "specOnly": false,
              "autoWatch": true,
              "createdAt": "2026-12-01T09:00:00.000Z",
              "updatedAt": "2026-12-01T09:00:00.000Z"
            },
            {
              "id": "t-live",
              "title": "制作中タスク",
              "memo": "実行中",
              "status": "building",
              "agent": "antigravity",
              "maxIterations": 3,
              "currentIteration": 1,
              "autoStart": false,
              "specOnly": false,
              "autoWatch": true,
              "createdAt": "2026-12-01T09:30:00.000Z",
              "updatedAt": "2026-12-01T09:30:00.000Z"
            }
          ],
          "runner": {
            "connected": true,
            "runnerId": "runner-TUF01",
            "hostname": "TUF01",
            "platform": "win32",
            "orcaReady": true,
            "ghReady": true,
            "installedAgents": [],
            "activeTaskId": null,
            "lastHeartbeatAt": "2026-12-01T12:00:00.000Z"
          },
          "settings": {
            "llmBaseUrl": "http://127.0.0.1:8083/v1",
            "llmApiKey": "",
            "llmModel": "inkling-2-mini",
            "llmExecutionNode": "server",
            "llmTemperature": 0.3,
            "projectsRootDir": "D:\\\\AI\\\\Projects",
            "githubAutoCreate": true,
            "githubVisibility": "private",
            "defaultAgent": "antigravity",
            "defaultMaxIterations": 3,
            "agentTimeoutMinutes": 25,
            "testTimeoutSeconds": 120,
            "autoStartLmStudio": true,
            "autoDetectEnabled": true,
            "autoDetectDelaySeconds": 4,
            "mem0Enabled": true,
            "mem0BaseUrl": "http://127.0.0.1:3771",
            "mem0ApiKey": "",
            "mem0UserId": "default",
            "mem0MaxResults": 6
          },
          "orcaOverview": {
            "projects": [],
            "inboxQuestions": [],
            "totalProjects": 0,
            "activeAgents": 0,
            "attentionCount": 0,
            "updatedAt": "2026-12-01T12:00:00.000Z"
          }
        }
        """.data(using: .utf8)!

        let msg = try JSONDecoder().decode(UiWsMessage.self, from: json)
        guard case .snapshot(let tasks, let runner, let settings, let overview, _) = msg else {
            return XCTFail("Expected snapshot message")
        }
        XCTAssertTrue(runner.connected)
        let output = BoardAssembler.build(tasks: tasks, overview: overview, settings: settings)
        XCTAssertEqual(output.allRows.map { $0.task?.id }, ["t-ask", "t-live", "t-done"])
        XCTAssertEqual(output.questionRows.count, 1)
        XCTAssertEqual(output.activeRows.count, 1)
        XCTAssertEqual(output.otherRows.count, 1)
    }

    func testDecodeAutonomyUpdatedWebSocketMessage() throws {
        let json = """
        {
          "type": "autonomy_updated",
          "autonomy": {
            "distillation": {
              "running": false,
              "lastRunAt": "2026-12-02T14:00:00.000Z",
              "lastTrigger": "manual",
              "totalScanned": 55,
              "processedCount": 55,
              "skippedAlreadyDistilled": 0,
              "memoriesAdded": 24,
              "memoriesDeduplicated": 3,
              "errorCount": 0,
              "lastError": null,
              "recentFacts": []
            },
            "generatingProposals": false,
            "lastProposalRunAt": "2026-12-02T14:05:00.000Z",
            "lastProposalNote": null,
            "lastProposalError": null,
            "proposals": [
              {
                "id": "p-1",
                "projectName": "ToDoDone",
                "repoId": null,
                "worktreeId": null,
                "orcaSessionId": null,
                "title": "改善案を自動表示",
                "category": "automation",
                "severity": "major",
                "issueEvidence": "自動テストで不整合を検出",
                "problem": "自動で改善案を見たい",
                "memoryBasis": ["自動化を好む"],
                "options": [
                  {
                    "id": "opt-1",
                    "label": "自動選択して一覧表示",
                    "summary": "アプリに結果を表示",
                    "pros": "すぐ確認できる",
                    "cons": "なし",
                    "specInstruction": "アプリに表示する"
                  }
                ],
                "selectedOptionId": "opt-1",
                "selectedBy": "auto",
                "selectionReason": "自動化志向に一致",
                "selectionConfidence": 90,
                "selectionMemoryBasis": ["自動化を好む"],
                "status": "selected",
                "linkedTaskId": null,
                "executionSummary": null,
                "effectiveness": {
                  "grade": "high",
                  "priorityTier": "high",
                  "score": 91,
                  "evaluatedSamples": 4,
                  "executionSuccessRate": 90,
                  "observedPassRate": 92,
                  "demoted": false,
                  "basis": ["対象プロジェクトの過去タスク実行結果: 完了 2件 / 失敗・中断 0件"],
                  "updatedAt": "2026-12-02T14:05:00.000Z"
                },
                "model": "inkling-2-mini",
                "createdAt": "2026-12-02T14:05:00.000Z",
                "updatedAt": "2026-12-02T14:05:00.000Z"
              }
            ],
            "autoDecisions": []
          }
        }
        """.data(using: .utf8)!

        let msg = try JSONDecoder().decode(UiWsMessage.self, from: json)
        guard case .autonomyUpdated(let autonomy) = msg else {
            return XCTFail("Expected autonomyUpdated message")
        }
        XCTAssertEqual(autonomy.distillation.memoriesAdded, 24)
        XCTAssertEqual(autonomy.proposals.count, 1)
        XCTAssertEqual(autonomy.proposals[0].severityLabel, "重大")
        XCTAssertEqual(autonomy.proposals[0].effectiveness?.grade, "high")
        XCTAssertEqual(autonomy.proposals[0].effectiveness?.score, 91)
        XCTAssertEqual(autonomy.proposals[0].effectiveness?.badgeLabel, "高優先 · 高効果 (91点)")
        XCTAssertEqual(autonomy.proposals[0].selectedOption?.label, "自動選択して一覧表示")
        XCTAssertTrue(AppSettings.default.proposeOnlyMajorIssues)
        XCTAssertTrue(AppSettings.default.stopWhenCompleted)
    }

    func testDecodeExtractedCommandAndExecutionResult() throws {
        let cmdJSON = """
        {
          "id": "cmd-abc123",
          "label": "テストを実行",
          "command": "npm test",
          "shell": "powershell",
          "dangerous": false,
          "description": null
        }
        """.data(using: .utf8)!
        let cmd = try JSONDecoder().decode(ExtractedCommand.self, from: cmdJSON)
        XCTAssertEqual(cmd.id, "cmd-abc123")
        XCTAssertEqual(cmd.command, "npm test")
        XCTAssertEqual(cmd.dangerous, false)

        let execJSON = """
        {
          "ok": true,
          "result": {
            "command": "npm test",
            "cwd": "D:\\\\AI\\\\Projects\\\\ToDoDone",
            "shell": "powershell",
            "exitCode": 0,
            "passed": true,
            "timedOut": false,
            "durationMs": 1240,
            "stdout": "all passed",
            "stderr": "",
            "executedAt": "2026-12-03T06:40:00.000Z"
          }
        }
        """.data(using: .utf8)!
        let env = try JSONDecoder().decode(CommandExecutionEnvelope.self, from: execJSON)
        XCTAssertTrue(env.ok)
        XCTAssertTrue(env.result.passed)
        XCTAssertEqual(env.result.exitCode, 0)
    }
}
