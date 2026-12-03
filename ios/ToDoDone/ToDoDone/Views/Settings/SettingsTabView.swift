import SwiftUI

/// Native iOS Settings Form covering:
/// 1. Server Connection (Tailscale / Home LAN / Custom + Auto-Fallback + Live Ping)
/// 2. Appearance (System / Light / Dark)
/// 3. Auto-Detect & Execution Defaults
/// 4. Local LLM (with 1-tap `ninfer-inkling` / `ninfer-27b` / LM Studio / Ollama presets + live test)
/// 5. Mem0 Memory configuration
/// 6. TUF01 Runner live status
struct SettingsTabView: View {
    @Environment(AppStore.self) private var store

    @State private var serverConfig: ServerConfiguration = .defaultConfig
    @State private var draft: AppSettings = .default
    @State private var isTestingServer = false
    @State private var serverTestMessage: (ok: Bool, text: String)?
    @State private var isSavingSettings = false
    @State private var isLoadingModels = false
    @State private var availableModels: [LlmModelInfo] = []
    @State private var isTestingLlm = false
    @State private var llmTestResult: LlmTestResult?
    @State private var isRefreshingRunner = false

    private var hasUnsavedServerSettings: Bool {
        draft != store.settings
    }

    var body: some View {
        NavigationStack {
            Form {
                // 1. Server Connection (Tailscale / Home LAN / Custom)
                Section {
                    Picker("接続先", selection: $serverConfig.preset) {
                        ForEach(ServerPreset.allCases) { preset in
                            Text(preset.label).tag(preset)
                        }
                    }

                    if serverConfig.preset == .custom {
                        TextField("http://100.111.213.86:3770", text: $serverConfig.customURLString)
                            .font(.subheadline.monospaced())
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    } else {
                        LabeledContent("接続 URL") {
                            Text(serverConfig.activeURLString)
                                .font(.caption.monospaced())
                                .foregroundStyle(.secondary)
                        }
                    }

                    Toggle("接続できないときに Tailscale ↔ LAN 自動切替", isOn: $serverConfig.autoFallback)

                    HStack(spacing: 12) {
                        Button {
                            Task { await applyConnection() }
                        } label: {
                            Text("この接続先を適用")
                                .font(.subheadline.weight(.semibold))
                        }

                        Spacer()

                        Button {
                            Task { await testServerConnection() }
                        } label: {
                            if isTestingServer {
                                ProgressView().controlSize(.small)
                            } else {
                                Text("接続テスト")
                                    .font(.subheadline)
                            }
                        }
                        .disabled(isTestingServer)
                    }

                    if let msg = serverTestMessage {
                        Label(msg.text, systemImage: msg.ok ? "checkmark.circle.fill" : "xmark.circle.fill")
                            .font(.footnote)
                            .foregroundStyle(msg.ok ? AppTheme.done : AppTheme.danger)
                    }
                } header: {
                    Text("サーバー接続 (intel-server-LZ)")
                } footer: {
                    Text("自宅 Wi-Fi でも外出先でも使える Tailscale（100.111.213.86:3770）がおすすめです。")
                }

                // 2. Appearance
                Section("外観") {
                    Picker("テーマ", selection: Binding(
                        get: { store.appearance },
                        set: { store.setAppearance($0) }
                    )) {
                        ForEach(AppAppearance.allCases) { mode in
                            Text(mode.label).tag(mode)
                        }
                    }
                    .pickerStyle(.segmented)
                }

                // 3. Auto-Detect & Execution
                Section("自動検知・実行") {
                    Toggle("メモ追加・編集時の自動検知", isOn: $draft.autoDetectEnabled)

                    Stepper(value: $draft.autoDetectDelaySeconds, in: 2 ... 30) {
                        LabeledContent("自動検知の待ち時間", value: "\(draft.autoDetectDelaySeconds) 秒")
                    }

                    Picker("標準エージェント", selection: $draft.defaultAgent) {
                        ForEach(store.installedAgentOptions) { ag in
                            Text(ag.label).tag(ag.id)
                        }
                    }

                    Stepper(value: $draft.defaultMaxIterations, in: 1 ... 10) {
                        LabeledContent("最大改善ループ", value: "\(draft.defaultMaxIterations) 回")
                    }

                    Toggle("新規プロジェクト時に GitHub を自動作成", isOn: $draft.githubAutoCreate)

                    if draft.githubAutoCreate {
                        Picker("リポジトリ公開設定", selection: $draft.githubVisibility) {
                            Text("Private（非公開）").tag("private")
                            Text("Public（公開）").tag("public")
                        }
                    }

                    LabeledContent("保存フォルダ") {
                        TextField("D:\\AI\\Projects", text: $draft.projectsRootDir)
                            .font(.caption.monospaced())
                            .multilineTextAlignment(.trailing)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    }
                }

                // 4. Local LLM Configuration
                Section {
                    // Quick 1-tap Presets
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 8) {
                            llmPresetButton(
                                title: "ninfer-inkling",
                                url: "http://127.0.0.1:8083/v1",
                                node: .server,
                                model: "inkling-2-mini"
                            )
                            llmPresetButton(
                                title: "ninfer-27b",
                                url: "http://127.0.0.1:8083/v1",
                                node: .server,
                                model: "qwen3.8-27b"
                            )
                            llmPresetButton(
                                title: "LM Studio",
                                url: "http://127.0.0.1:1234/v1",
                                node: .runner,
                                model: ""
                            )
                            llmPresetButton(
                                title: "Ollama",
                                url: "http://127.0.0.1:11434/v1",
                                node: .runner,
                                model: ""
                            )
                        }
                        .padding(.vertical, 2)
                    }

                    Picker("実行ノード", selection: $draft.llmExecutionNode) {
                        ForEach(LlmExecutionNode.allCases, id: \.self) { node in
                            Text(node.label).tag(node)
                        }
                    }

                    LabeledContent("API URL") {
                        TextField("http://127.0.0.1:8083/v1", text: $draft.llmBaseUrl)
                            .font(.caption.monospaced())
                            .multilineTextAlignment(.trailing)
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    }

                    LabeledContent("モデル名") {
                        TextField("自動選択", text: $draft.llmModel)
                            .font(.caption.monospaced())
                            .multilineTextAlignment(.trailing)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    }

                    if !availableModels.isEmpty {
                        Picker("取得済みモデルから選ぶ", selection: $draft.llmModel) {
                            Text("自動選択").tag("")
                            ForEach(availableModels) { m in
                                Text(m.id).tag(m.id)
                            }
                        }
                    }

                    HStack {
                        Button {
                            Task { await fetchLlmModels() }
                        } label: {
                            if isLoadingModels {
                                ProgressView().controlSize(.small)
                            } else {
                                Text("モデル一覧を取得")
                            }
                        }
                        .disabled(isLoadingModels)

                        Spacer()

                        Button {
                            Task { await testLlm() }
                        } label: {
                            if isTestingLlm {
                                ProgressView().controlSize(.small)
                            } else {
                                Text("LLM 接続テスト")
                            }
                        }
                        .disabled(isTestingLlm)
                    }

                    if let res = llmTestResult {
                        VStack(alignment: .leading, spacing: 4) {
                            Label(
                                res.ok
                                    ? "接続成功 (\(res.model) · \(Int(res.latencyMs))ms)"
                                    : "接続失敗: \(res.error ?? "不明なエラー")",
                                systemImage: res.ok ? "checkmark.circle.fill" : "xmark.circle.fill"
                            )
                            .font(.footnote)
                            .foregroundStyle(res.ok ? AppTheme.done : AppTheme.danger)
                            if let preview = res.replyPreview, !preview.isEmpty {
                                Text(preview)
                                    .font(.caption)
                                    .foregroundStyle(.secondary)
                                    .lineLimit(2)
                            }
                        }
                    }
                } header: {
                    Text("ローカル LLM")
                }

                // 5. Mem0 Memory Settings
                Section("Mem0 メモリ") {
                    Toggle("Mem0 メモリを有効にする", isOn: $draft.mem0Enabled)

                    LabeledContent("Mem0 URL") {
                        TextField("http://127.0.0.1:3771", text: $draft.mem0BaseUrl)
                            .font(.caption.monospaced())
                            .multilineTextAlignment(.trailing)
                            .keyboardType(.URL)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    }

                    LabeledContent("ユーザー ID") {
                        TextField("default", text: $draft.mem0UserId)
                            .font(.caption.monospaced())
                            .multilineTextAlignment(.trailing)
                            .textInputAutocapitalization(.never)
                            .autocorrectionDisabled()
                    }

                    Stepper(value: $draft.mem0MaxResults, in: 1 ... 15) {
                        LabeledContent("プロンプト参照件数", value: "\(draft.mem0MaxResults) 件")
                    }

                    Toggle("Orca / Antigravity 対話を自動蒸留", isOn: $draft.autoDistillEnabled)
                    Toggle("Mem0 から改善案を自動生成", isOn: $draft.autoProposeEnabled)
                    Toggle("大きなバグ・不整合のみ提案（問題なければ何もしない）", isOn: $draft.proposeOnlyMajorIssues)
                    Toggle("選択肢を Mem0 で自動選択", isOn: $draft.autoSelectOptionsEnabled)
                    Toggle("完了と判断したらそれ以上なにもしない", isOn: $draft.stopWhenCompleted)
                    Toggle("選択済の改善案を Orca へ自動投入", isOn: $draft.autoExecuteProposalsEnabled)
                    Stepper(value: $draft.autoProposeIntervalMinutes, in: 10 ... 360, step: 10) {
                        LabeledContent("自律サイクル間隔", value: "\(draft.autoProposeIntervalMinutes) 分")
                    }
                }

                // 6. Runner & System Status
                Section("Windows Runner 状態") {
                    LabeledContent("接続") {
                        HStack(spacing: 6) {
                            LivePulseDot(
                                color: store.runner.connected ? AppTheme.done : AppTheme.danger,
                                size: 8,
                                animate: store.runner.connected
                            )
                            Text(store.runner.connected ? (store.runner.hostname ?? "オンライン") : "オフライン")
                                .font(.subheadline)
                        }
                    }
                    LabeledContent("Orca CLI", value: store.runner.orcaReady ? "利用可能" : "未確認")
                    LabeledContent("GitHub CLI", value: store.runner.ghReady ? "利用可能" : "未確認")
                    LabeledContent("ライブ同期 (WS)", value: store.wsConnected ? "接続中" : "再接続待機")

                    Button {
                        Task {
                            isRefreshingRunner = true
                            await store.refreshRunner()
                            isRefreshingRunner = false
                        }
                    } label: {
                        HStack {
                            Text("Runner・Orca を再取得")
                            Spacer()
                            if isRefreshingRunner {
                                ProgressView().controlSize(.small)
                            }
                        }
                    }
                    .disabled(isRefreshingRunner || !store.runner.connected)
                }
            }
            .navigationTitle("設定")
            .navigationBarTitleDisplayMode(.large)
            .toolbar {
                if hasUnsavedServerSettings {
                    ToolbarItem(placement: .confirmationAction) {
                        Button {
                            Task { await saveServerSettings() }
                        } label: {
                            if isSavingSettings {
                                ProgressView()
                            } else {
                                Text("保存").fontWeight(.semibold)
                            }
                        }
                        .disabled(isSavingSettings)
                    }
                }
            }
            .onAppear {
                serverConfig = store.serverConfig
                draft = store.settings
            }
            .onChange(of: store.settings) { oldValue, updated in
                if draft == oldValue {
                    draft = updated
                }
            }
        }
    }

    private func llmPresetButton(title: String, url: String, node: LlmExecutionNode, model: String) -> some View {
        Button {
            Haptics.light()
            draft.llmBaseUrl = url
            draft.llmExecutionNode = node
            draft.llmModel = model
        } label: {
            Text(title)
                .font(.caption.weight(.semibold))
                .padding(.horizontal, 10)
                .padding(.vertical, 6)
                .background(
                    draft.llmModel == model && draft.llmBaseUrl == url ? AppTheme.primaryButtonBackground : AppTheme.subtleFill,
                    in: Capsule()
                )
                .foregroundStyle(
                    draft.llmModel == model && draft.llmBaseUrl == url ? AppTheme.primaryButtonForeground : .primary
                )
        }
        .buttonStyle(.plain)
    }

    private func applyConnection() async {
        Haptics.medium()
        await store.applyServerConfiguration(serverConfig)
        serverConfig = store.serverConfig
        draft = store.settings
    }

    private func testServerConnection() async {
        isTestingServer = true
        serverTestMessage = nil
        defer { isTestingServer = false }
        do {
            let (health, ms) = try await store.api.checkHealth(overrideBaseURL: serverConfig.activeURLString, timeout: 6)
            let runnerText = health.runnerConnected ? "Runner: \(health.runner.hostname ?? "OK")" : "Runner オフライン"
            serverTestMessage = (true, "接続OK (\(ms)ms · \(runnerText))")
            Haptics.success()
        } catch {
            serverTestMessage = (false, error.localizedDescription)
            Haptics.error()
        }
    }

    private func saveServerSettings() async {
        isSavingSettings = true
        defer { isSavingSettings = false }
        do {
            try await store.saveSettings(draft)
        } catch {
            Haptics.error()
            store.showToast(error.localizedDescription, kind: .error)
        }
    }

    private func fetchLlmModels() async {
        isLoadingModels = true
        defer { isLoadingModels = false }
        do {
            availableModels = try await store.api.fetchLlmModels(settings: draft)
            Haptics.light()
            store.showToast("モデル \(availableModels.count) 件を取得しました", kind: .info)
        } catch {
            Haptics.error()
            store.showToast(error.localizedDescription, kind: .error)
        }
    }

    private func testLlm() async {
        isTestingLlm = true
        llmTestResult = nil
        defer { isTestingLlm = false }
        do {
            llmTestResult = try await store.api.testLlm(settings: draft)
            if llmTestResult?.ok == true { Haptics.success() } else { Haptics.error() }
        } catch {
            Haptics.error()
            llmTestResult = LlmTestResult(
                ok: false,
                node: draft.llmExecutionNode.rawValue,
                baseUrl: draft.llmBaseUrl,
                model: draft.llmModel,
                latencyMs: 0,
                replyPreview: nil,
                error: error.localizedDescription
            )
        }
    }
}
