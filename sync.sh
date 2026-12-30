#!/usr/bin/env bash
# GitHubの最新を取得し、各AIのスキル置き場にリンクを張る（pushはしない）
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PLUGIN_DIR="$REPO_DIR/plugins/my-skills"
COMMON_SKILLS_DIR="$PLUGIN_DIR/skills"         # 全AI共通
CLAUDE_SKILLS_DIR="$PLUGIN_DIR/skills-claude"  # Claude限定
CLAUDE_TARGET_DIR="$HOME/.claude/skills"       # Claude Code
AGENTS_TARGET_DIR="$HOME/.agents/skills"       # Codex, Cursor, Gemini CLI など

pull_latest() {
  if ! git -C "$REPO_DIR" rev-parse --abbrev-ref '@{upstream}' >/dev/null 2>&1; then
    echo "skip pull: まだpush先が設定されていません"
    return
  fi
  git -C "$REPO_DIR" pull --ff-only --quiet ||
    echo "warn: pullに失敗。手元の内容のままリンクします" >&2
}

# このリポジトリを指すリンクだけを消す（ほかのスキルには触らない）
remove_old_links() {
  local target_dir="$1"
  find "$target_dir" -maxdepth 1 -type l -lname "$PLUGIN_DIR/*" -delete
}

link_skill() {
  local skill_dir="$1" target_dir="$2"
  local link_path="$target_dir/$(basename "$skill_dir")"
  if [[ -e "$link_path" || -L "$link_path" ]]; then
    echo "warn: $link_path が既にあるので飛ばします" >&2
    return
  fi
  ln -s "$skill_dir" "$link_path"
}

link_skills() {
  local source_dir="$1" target_dir="$2"
  for skill_file in "$source_dir"/*/SKILL.md; do
    link_skill "$(dirname "$skill_file")" "$target_dir"
  done
}

# 使い方: sync_target <置き場> <リンク元>...
sync_target() {
  local target_dir="$1"
  local source_dirs=("${@:2}")
  mkdir -p "$target_dir"
  remove_old_links "$target_dir"
  for source_dir in "${source_dirs[@]}"; do
    link_skills "$source_dir" "$target_dir"
  done
  echo "synced: $target_dir"
}

shopt -s nullglob  # スキルが1つもないフォルダは何もしない
pull_latest
sync_target "$CLAUDE_TARGET_DIR" "$COMMON_SKILLS_DIR" "$CLAUDE_SKILLS_DIR"
sync_target "$AGENTS_TARGET_DIR" "$COMMON_SKILLS_DIR"
