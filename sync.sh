#!/usr/bin/env bash
# GitHubの最新を取得し、各AIのスキル置き場にリンクを張る（pushはしない）
set -euo pipefail

REPO_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SKILLS_DIR="$REPO_DIR/plugins/my-skills/skills"
TARGET_DIRS=(
  "$HOME/.claude/skills"  # Claude Code
  "$HOME/.agents/skills"  # Codex, Cursor, Gemini CLI など
)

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
  find "$target_dir" -maxdepth 1 -type l -lname "$SKILLS_DIR/*" -delete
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

sync_target() {
  local target_dir="$1"
  local skill_files=("$SKILLS_DIR"/*/SKILL.md)
  mkdir -p "$target_dir"
  remove_old_links "$target_dir"
  for skill_file in "${skill_files[@]}"; do
    link_skill "$(dirname "$skill_file")" "$target_dir"
  done
  echo "synced: $target_dir"
}

pull_latest
for target_dir in "${TARGET_DIRS[@]}"; do
  sync_target "$target_dir"
done
