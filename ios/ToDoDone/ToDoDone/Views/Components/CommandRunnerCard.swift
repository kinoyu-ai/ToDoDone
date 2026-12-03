import SwiftUI

/// One-touch command runner card for iPhone:
/// Lists runnable shell commands extracted from an Orca reply, runs them on TUF01 Runner
/// with a single thumb tap (confirmation dialog only for destructive patterns), shows live
/// PASS/FAIL + stdout/stderr output, and lets you send the result back to Orca in 1 tap.
struct CommandRunnerCard: View {
    @Environment(AppStore.self) private var store

    let sessionId: String
    let commands: [ExtractedCommand]
    let onSendResultToOrca: ((String) async -> Void)?

    @State private var runningCommandId: String?
    @State private var results: [String: CommandExecutionResult] = [:]
    @State private var expandedIds: Set<String> = []
    @State private var sendingResultId: String?
    @State private var pendingDangerousCommand: ExtractedCommand?

    var body: some View {
        if !commands.isEmpty {
            VStack(alignment: .leading, spacing: 10) {
                HStack(spacing: 6) {
                    Image(systemName: "terminal.fill")
                        .font(.caption.weight(.bold))
                        .foregroundStyle(.primary)
                    Text("回答内のコマンド（ワンタッチ実行）")
                        .font(.footnote.weight(.semibold))
                        .foregroundStyle(.secondary)
                    Spacer()
                    Text("\(commands.count)件")
                        .font(.caption2.weight(.semibold).monospacedDigit())
                        .foregroundStyle(.tertiary)
                }

                ForEach(commands) { cmd in
                    commandRow(cmd)
                }
            }
            .padding(14)
            .background(AppTheme.surfaceBackground, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .confirmationDialog(
                "注意が必要なコマンドを実行しますか？",
                isPresented: Binding(
                    get: { pendingDangerousCommand != nil },
                    set: { if !$0 { pendingDangerousCommand = nil } }
                ),
                titleVisibility: .visible
            ) {
                if let cmd = pendingDangerousCommand {
                    Button("実行する", role: .destructive) {
                        pendingDangerousCommand = nil
                        Task { await execute(cmd) }
                    }
                }
                Button("キャンセル", role: .cancel) {
                    pendingDangerousCommand = nil
                }
            } message: {
                if let cmd = pendingDangerousCommand {
                    Text(cmd.command)
                }
            }
        }
    }

    private func commandRow(_ cmd: ExtractedCommand) -> some View {
        let isRunning = runningCommandId == cmd.id
        let isBusy = runningCommandId != nil
        let res = results[cmd.id]
        let isExpanded = expandedIds.contains(cmd.id)

        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .center, spacing: 10) {
                VStack(alignment: .leading, spacing: 3) {
                    HStack(spacing: 6) {
                        Text(cmd.label)
                            .font(.subheadline.weight(.semibold))
                            .foregroundStyle(.primary)
                            .lineLimit(1)

                        if cmd.dangerous == true {
                            StatusPill(text: "注意", tone: .danger)
                        }

                        if let res {
                            let secs = String(format: "%.1fs", res.durationMs / 1000.0)
                            StatusPill(
                                text: res.passed ? "PASS \(secs)" : "FAIL",
                                tone: res.passed ? .done : .danger,
                                monospaced: true
                            )
                        }
                    }

                    Text(cmd.command)
                        .font(.caption.monospaced())
                        .foregroundStyle(.secondary)
                        .lineLimit(2)
                        .textSelection(.enabled)
                }

                Spacer(minLength: 4)

                Button {
                    if cmd.dangerous == true {
                        Haptics.warning()
                        pendingDangerousCommand = cmd
                    } else {
                        Task { await execute(cmd) }
                    }
                } label: {
                    HStack(spacing: 5) {
                        if isRunning {
                            ProgressView()
                                .controlSize(.small)
                                .tint(AppTheme.primaryButtonForeground)
                        } else {
                            Image(systemName: "play.fill")
                                .font(.caption.weight(.bold))
                        }
                        Text(isRunning ? "実行中" : "実行")
                            .font(.subheadline.weight(.semibold))
                    }
                    .padding(.horizontal, 14)
                    .frame(minHeight: 44)
                    .foregroundStyle(AppTheme.primaryButtonForeground)
                    .background(AppTheme.primaryButtonBackground, in: RoundedRectangle(cornerRadius: 11, style: .continuous))
                }
                .buttonStyle(.plain)
                .disabled(isBusy || !store.runner.connected)
                .opacity((isBusy || !store.runner.connected) ? 0.45 : 1)
                .accessibilityLabel("\(cmd.label) を実行")
            }

            if let res {
                let output = Self.combinedOutput(res)
                Divider()
                HStack(spacing: 8) {
                    Button {
                        withAnimation(.easeOut(duration: 0.16)) {
                            if isExpanded {
                                expandedIds.remove(cmd.id)
                            } else {
                                expandedIds.insert(cmd.id)
                            }
                        }
                    } label: {
                        HStack(spacing: 4) {
                            Image(systemName: isExpanded ? "chevron.down" : "chevron.right")
                                .font(.caption2.weight(.semibold))
                            Text(output.isEmpty ? "出力なし (exit \(res.exitCode.map(String.init) ?? "timeout"))" : "出力を見る")
                                .font(.caption.weight(.medium))
                        }
                        .foregroundStyle(.secondary)
                    }
                    .buttonStyle(.plain)

                    Spacer()

                    if let onSendResultToOrca {
                        Button {
                            Task {
                                sendingResultId = cmd.id
                                await onSendResultToOrca(Self.formatResultForOrca(res))
                                sendingResultId = nil
                            }
                        } label: {
                            if sendingResultId == cmd.id {
                                ProgressView().controlSize(.small)
                            } else {
                                Label("結果をOrcaへ送る", systemImage: "paperplane.fill")
                                    .font(.caption.weight(.semibold))
                            }
                        }
                        .buttonStyle(.bordered)
                        .controlSize(.small)
                        .disabled(sendingResultId != nil || !store.runner.connected)
                    }
                }

                if isExpanded && !output.isEmpty {
                    ScrollView(.horizontal, showsIndicators: false) {
                        Text(output)
                            .font(.caption2.monospaced())
                            .foregroundStyle(.secondary)
                            .textSelection(.enabled)
                            .frame(maxWidth: .infinity, alignment: .leading)
                    }
                    .frame(maxHeight: 160)
                    .padding(10)
                    .background(AppTheme.groupedBackground, in: RoundedRectangle(cornerRadius: 9, style: .continuous))
                }
            }
        }
        .padding(12)
        .background(AppTheme.subtleFill, in: RoundedRectangle(cornerRadius: 12, style: .continuous))
    }

    private func execute(_ cmd: ExtractedCommand) async {
        guard runningCommandId == nil, store.runner.connected else { return }
        runningCommandId = cmd.id
        Haptics.medium()
        defer { runningCommandId = nil }
        if let res = await store.runSessionCommand(sessionId: sessionId, command: cmd.command, shell: cmd.shell) {
            results[cmd.id] = res
            expandedIds.insert(cmd.id)
        }
    }

    private static func combinedOutput(_ res: CommandExecutionResult) -> String {
        let parts = [
            res.stdout.trimmingCharacters(in: .whitespacesAndNewlines),
            res.stderr.trimmingCharacters(in: .whitespacesAndNewlines),
        ].filter { !$0.isEmpty }
        let joined = parts.joined(separator: "\n")
        return joined.count > 2600 ? String(joined.prefix(2600)) + "\n…(省略)" : joined
    }

    private static func formatResultForOrca(_ res: CommandExecutionResult) -> String {
        let out = combinedOutput(res)
        let secs = String(format: "%.1f", res.durationMs / 1000.0)
        let status = res.passed
            ? "成功 (終了コード 0 / \(secs)秒)"
            : (res.timedOut ? "タイムアウト (\(secs)秒)" : "失敗 (終了コード \(res.exitCode.map(String.init) ?? "unknown") / \(secs)秒)")
        var lines = [
            "回答内のコマンドをワンタッチ実行しました。",
            "コマンド: `\(res.command)`",
            "結果: \(status)",
        ]
        if !out.isEmpty {
            lines.append("```\n\(out)\n```")
        }
        return lines.joined(separator: "\n")
    }
}
