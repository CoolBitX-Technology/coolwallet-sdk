#!/bin/bash
# sh scripts/update_changelog.sh @coolwallet/ada@2.0.0
# sh scripts/update_changelog.sh @coolwallet/ada@2.1.0-beta.1
#
# 每個 tag 各自一個區塊，標題就是 tag 的版號：正式版「## 2.1.0」、beta「## 2.1.0-beta.1」。
# 新區塊一律插在最上方；之後發其他版本也不會回頭修改已寫好的區塊。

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

heading="## $version"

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

if [ -z "$pr_line" ]; then
    echo "⚠️ 沒有 PR 資訊，不新增項目"
    exit 0
fi

mkdir -p "$package_dir"
if [ ! -f "$changelog_file" ]; then
    printf '# Changelog\n\n' > "$changelog_file"
    echo "✅ 建立新 changelog"
fi

if grep -qxF "$heading" "$changelog_file"; then
    # 同一個 tag 重跑時區塊已存在：只檢查這個區塊裡有沒有同一個 PR（不同版本的區塊可以列同一個 PR）
    if [[ "$pr_line" =~ \(#([0-9]+)\)$ ]] && awk -v heading="$heading" -v pr="(#${BASH_REMATCH[1]})" '
        $0 == heading { inside=1; next }
        inside && /^## / { inside=0 }
        inside && index($0, pr) { found=1 }
        END { exit !found }
    ' "$changelog_file"; then
        echo "⚠️ PR 已存在於 $heading，跳過"
        exit 0
    fi
    # 插在該區塊第一行。PR 標題用 ENVIRON 傳：awk -v 會把標題裡的 \n、\t 等字面文字轉譯掉
    PR_LINE="$pr_line" awk -v heading="$heading" '
        { print }
        $0 == heading && !inserted { print ENVIRON["PR_LINE"]; inserted=1 }
    ' "$changelog_file" > "$changelog_file.tmp" && mv "$changelog_file.tmp" "$changelog_file"
    echo "✅ 加入 $heading"
else
    # 新區塊：插在「# Changelog」標題之後
    {
        head -n 2 "$changelog_file"
        printf '%s\n%s\n\n' "$heading" "$pr_line"
        tail -n +3 "$changelog_file"
    } > "$changelog_file.tmp" && mv "$changelog_file.tmp" "$changelog_file"
    echo "✅ 新增 $heading"
fi
