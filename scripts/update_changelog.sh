#!/bin/bash
# sh scripts/update_changelog.sh @coolwallet/ada@2.0.0
# sh scripts/update_changelog.sh @coolwallet/ada@2.1.0-beta.1
#
# 正式版寫在「## 2.1.0」；預發布版（beta / alpha / rc…）寫在「## 2.1.0 (beta)」，
# 等正式版 tag 進來時再把標題改回「## 2.1.0」，避免被誤認為已正式發布。
# 是否「已正式發布」以 repo 裡有沒有正式版 tag（@coolwallet/<pkg>@2.1.0）為準。

set -e

TAG_NAME="$1"
REPO="${GITHUB_REPOSITORY:-CoolBitX-Technology/coolwallet-sdk}"

echo "🏷️ 處理 tag: $TAG_NAME"

# 驗證格式並解析
if [[ ! "$TAG_NAME" =~ ^@coolwallet/(.+)@(.+)$ ]]; then
    echo "❌ tag 格式錯誤"
    exit 1
fi

package_name="${BASH_REMATCH[1]}"
version="${BASH_REMATCH[2]}"
version="${version%%+*}"       # 去掉 build metadata（2.1.0+build.5）
base_version="${version%%-*}"

# 正式版 tag 已存在 → 這個版號已發布，不論這次是不是 beta，都寫進「## 2.1.0」
# （涵蓋 beta tag 比正式版晚跑的亂序 / rerun 情況）
if [ "$version" = "$base_version" ] || git rev-parse -q --verify "refs/tags/@coolwallet/$package_name@$base_version" >/dev/null; then
    heading="## $base_version"
else
    prerelease="${version#*-}"           # beta.1
    prerelease_label="${prerelease%%.*}" # beta
    [[ "$prerelease_label" =~ ^[0-9]*$ ]] && prerelease_label="prerelease" # 2.1.0-0
    heading="## $base_version ($prerelease_label)"
fi

echo "📦 $package_name | 🔖 $version → $heading"

# 決定目錄
[ -d "packages/$package_name" ] && package_dir="packages/$package_name" || package_dir="packages/coin-$package_name"
changelog_file="$package_dir/CHANGELOG.md"

echo "📁 $package_dir"

# 取得 commit SHA 和 PR 資訊
commit_sha=$(git rev-list -n 1 "$TAG_NAME")
# API 出錯就讓 run 失敗（看得到紅燈、可以 rerun），只有查得到但沒有對應 PR 時才略過
if ! pr_line=$(gh api "repos/$REPO/commits/$commit_sha/pulls" --jq '.[0] | select(. != null) | "- " + .title + " (#" + (.number|tostring) + ")"'); then
    echo "❌ 查詢 $commit_sha 對應的 PR 失敗"
    exit 1
fi
echo "📝 ${pr_line:-（找不到對應 PR）}"

# 建立目錄
mkdir -p "$package_dir"

if [ ! -f "$changelog_file" ]; then
    printf '# Changelog\n\n' > "$changelog_file"
    echo "✅ 建立新 changelog"
fi

# 同版號的既有標題改成這次的標題，確保一個版本只有一個區塊：
#   「## 2.1.0 (beta)」→ 正式版「## 2.1.0」、或 beta 之後發 rc 的「## 2.1.0 (rc)」
#   「## 2.1.0」但正式版 tag 還不存在（舊流程把 beta 直接寫成正式版號）→「## 2.1.0 (beta)」
awk -v plain="## $base_version" -v prefix="## $base_version (" -v heading="$heading" '
    ($0 == plain || (index($0, prefix) == 1 && /\)$/)) && $0 != heading { print heading; renamed=1; next }
    { print }
    END { if (renamed) print "✅ 標題更新為 " heading > "/dev/stderr" }
' "$changelog_file" > "$changelog_file.tmp" && mv "$changelog_file.tmp" "$changelog_file"

if [ -z "$pr_line" ]; then
    echo "⚠️ 沒有 PR 資訊，不新增項目"
    exit 0
fi

# 檢查是否重複
if [[ "$pr_line" =~ \(#([0-9]+)\)$ ]] && grep -qF "(#${BASH_REMATCH[1]})" "$changelog_file"; then
    echo "⚠️ PR 已存在，跳過"
    exit 0
fi

if grep -qxF "$heading" "$changelog_file"; then
    # 版本區塊已存在：插在該區塊第一行
    # PR 標題用 ENVIRON 傳：awk -v 會把標題裡的 \n、\t 等字面文字轉譯掉
    PR_LINE="$pr_line" awk -v heading="$heading" '
        { print }
        $0 == heading && !inserted { print ENVIRON["PR_LINE"]; inserted=1 }
    ' "$changelog_file" > "$changelog_file.tmp" && mv "$changelog_file.tmp" "$changelog_file"
    echo "✅ 加入 $heading"
else
    # 新版本區塊：插在「# Changelog」標題之後
    {
        head -n 2 "$changelog_file"
        printf '%s\n%s\n\n' "$heading" "$pr_line"
        tail -n +3 "$changelog_file"
    } > "$changelog_file.tmp" && mv "$changelog_file.tmp" "$changelog_file"
    echo "✅ 新增 $heading"
fi
