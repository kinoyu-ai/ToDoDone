# todoo for iPhone (Native SwiftUI)

`todoo`（`intel-server-LZ:3770` + `TUF01` Windows Runner + Orca + Mem0）を片手で直感的に操作するためのネイティブ iOS アプリ（SwiftUI / iOS 17+）です。

## 主な機能と UI 設計

- **片手操作・フォーカス重視の 4 タブ構成**
  - **ホーム**: 優先度順（**要対応 `?`** → **進行中** → **メモ・完了** → **待機中の Orca プロジェクト**）に自動整理。右下の `+` ボタンからワンタップでキーボード即起動のクイックメモ追加。
  - **スワイプ操作**:
    - 要対応行: 右スワイプで「答える」シート、左スワイプで「無視」
    - 進行中行: 左スワイプで「停止」または「再テスト」
    - メモ行: 右スワイプで「完了 / 再実行」、左スワイプで「削除」
  - **要対応シート (`?`)**: ローカル LLM が整理した要点・PC/デバイス操作チェックリスト・親指サイズのワンタップ回答ボタン・自動テスト結果・キーボード連動返信欄を 1 画面に集約。
  - **自動テスト**: 全プロジェクトの自動テスト状況（テスト中 / バグ検出 / 合格 / 未実行）を一覧し、1 タップまたは右スワイプで「再テスト」。
  - **記憶 (Mem0)**: セルフホスト Mem0 の稼働確認、日本語対応の意味検索（`.searchable`）、手動記憶追加、スワイプ削除。
  - **設定**: **Tailscale (`http://100.111.213.86:3770`)** / **自宅 LAN (`http://192.168.1.109:3770`)** / **カスタム URL** のワンタップ切替と自動フォールバック、外観切替（システム / ライト / ダーク）、ローカル LLM プリセット、Mem0 設定。

## Mac 不要：GitHub Actions で `.ipa` をビルドして iPhone に入れる手順

`.github/workflows/ios-build.yml` により、`ios/` を変更して push（または Actions タブから手動実行）するだけで、GitHub の macOS ランナーがユニットテスト実行 → 未署名 `ToDoDone.ipa` ビルド → **Releases (`ios-latest`)** と **Actions Artifact** へ自動公開します。

1. GitHub の **Releases (`ios-latest`)** から `ToDoDone.ipa` をダウンロードします。
2. 以下のいずれかで iPhone に署名・インストールします（Apple Developer 有料アカウント不要）：
   - **Windows PC から入れる（一番簡単）**: [Sideloadly](https://sideloadly.io/) に iPhone を USB 接続し、`ToDoDone.ipa` をドラッグ＆ドロップ → Apple ID で署名してインストール。
   - **iPhone 単体で入れる**: **SideStore** または **AltStore** が入っていれば、iPhone の Safari で `ToDoDone.ipa` をダウンロードしてそのままインポート。
3. 初回起動前に iPhone の **設定 → 一般 → VPNとデバイス管理** でご自身の Apple ID を「信頼」してください。初回起動時にローカルネットワーク許可ダイアログが出たら **許可** をタップします。

## Mac / Xcode でのビルド・実機インストール手順

`ToDoDone.xcodeproj` はそのまま Xcode で開けます（XcodeGen のインストール不要）。

1. Mac で `ios/ToDoDone/ToDoDone.xcodeproj` を Xcode（Xcode 15 / 16 以降）で開きます。
2. 左ペインで `ToDoDone` プロジェクト → Targets `ToDoDone` → **Signing & Capabilities** を開き、**Team** にご自身の Apple ID（Personal Team 可）を選択し、必要であれば Bundle Identifier（例: `local.todoo.ios`）をユニークな値に変更します。
3. iPhone を USB 接続（またはワイヤレスデバッグ接続）してターゲットに選び、**⌘R** でビルド＆インストールします。
   - 初回起動時に iPhone の「ローカルネットワークへのアクセス許可」が表示されたら **許可** をタップしてください。
   - デフォルトは **Tailscale (`http://100.111.213.86:3770`)** に接続し、未接続時は自動で自宅 LAN (`http://192.168.1.109:3770`) にフォールバックします。

### XcodeGen でプロジェクトを再生成したい場合（任意）

```bash
cd ios/ToDoDone
xcodegen generate
```
