# ai-skills

自作スキルの正本。編集は必ずこのリポジトリで行う。

## 初回（WSL）

```bash
cd ~/ai-skills
./sync.sh
```

## 普段の操作

1. 既存スキルを編集する：`plugins/my-skills/skills/<名前>/SKILL.md` を直す。ローカルには保存した時点で反映される
2. スキルを追加・削除・改名する：フォルダを変更して `./sync.sh` を実行する
3. ほかのPCやチャット版へ届ける：commitしてpushする。ほかのPCでは `./sync.sh` を実行する

`warn: ... が既にあるので飛ばします` と出たら、同名のスキルが置き場に直接ある。
中身を見比べ、残したい方をこのリポジトリに入れ、置き場側を退避してから再実行する。

## 構成

- `.claude-plugin/marketplace.json`：チャット版に登録するときの目録
- `plugins/my-skills/`：スキルを束ねたプラグイン
- `vscode/`：スキルと組み合わせて使うVS Code拡張。入れ方は各フォルダのREADMEを見る（`sync.sh` では入らない）
- `sync.sh`：pullして `~/.claude/skills` と `~/.agents/skills` にリンクを張る
