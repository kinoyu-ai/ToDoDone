# ToDoDone

「作りたいもの」をToDoメモ感覚で書くだけで、**ローカルLLMによる仕様書化 → フォルダ＆GitHubプライベートリポジトリ作成 → Orcaエージェントへの仕様ベース制作指示 → 自動テスト＆画面プローブ → ローカルLLMによる仕様ベース評価＆自動フィードバックループ**までを一気通貫で進める自律開発メモアプリです。

## 特徴

- **ローカルLLMの指示は純粋な「仕様ベース」**：
  - 言語・フレームワーク・ファイル構造・コード実装などの技術指示を一切出さず、「利用者が何を見てどう操作し、何が起きるべきか（受け入れ条件）」という仕様の言葉だけで `SPEC.md` とフィードバックを作成します。
  - 技術選定・設計・実装は Orca 側のコーディングエージェントに委ねます。
- **分散アーキテクチャ（intel-server + TUF01 Orca）**：
  - **Hub Server + Web UI (`packages/server`, `packages/web`)**：`intel-server-LZ` 上で常時稼働。PCやiPhone（Tailscale経由）からいつでも思いついたメモを登録できます。
  - **TUF01 Runner (`packages/runner`)**：Orca が動作する Windows PC (`TUF01`) 上で常駐し、Hub Server と WebSocket でリアルタイム連携。オフライン時に溜まったメモも起動時に自動で消化します。
- **自動テスト＋仕様達成フィードバックループ**：
  - 成果物のテスト・ビルド・起動確認（Webアプリの場合は一時配信＋Orca内蔵ブラウザのスナップショット取得）を自動実行し、ローカルLLMが受け入れ条件と照合して合否判定。
  - 未達であれば仕様ベースのフィードバックを Orca へ自動返送し、設定した上限回数まで改善ループを回します。

## 構成

```text
packages/
├── shared/  共通型定義・仕様ベースプロンプト・JSON抽出パーサー
├── server/  Hub Server (HTTP API + WebSocket + Node.js組み込み node:sqlite)
├── runner/  TUF01 ワーカー (Local LLM + git/gh + Orca CLI + 自動テスト)
└── web/     Web UI (React + Vite + Tailwind CSS)
```

## 起動方法

### 1. ビルドとテスト

```bash
npm install
npm run build
npm test
```

### 2. Hub Server (`intel-server-LZ`)

```bash
npm run start:server
# デフォルトポート: 3770 (PORT / HOST 環境変数で変更可能)
```

`scripts/deploy-intel-server.ps1` で `intel-server-LZ` へ一括デプロイ＆ `systemd --user` サービス化できます。

### 3. TUF01 Runner (`TUF01` Windows)

リポジトリ直下に `.tododone-runner.json`（Git管理外）を配置して起動します：

```json
{
  "hubUrl": "ws://100.111.213.86:3770/ws/runner",
  "runnerToken": "<serverのランナートークン>"
}
```

```powershell
.\scripts\start-runner.ps1
```
