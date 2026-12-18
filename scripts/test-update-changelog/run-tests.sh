#!/bin/bash
# 本機測試 .github/workflows/update-changelog.yml + scripts/update_changelog.sh
#
# 用法：bash scripts/test-update-changelog/run-tests.sh
# 需要：git、jq、python3、ruby（只用來解析 workflow YAML）
#
# 做法：在暫存目錄建一個 bare repo 當 origin，用 fake-gh.py 取代 gh CLI（PR 狀態存在 JSON 檔，
# 並用真的 jq 執行 workflow 裡的 --jq；建 commit / 更新分支的 API 也由它直接寫進 bare repo），再把 workflow YAML 裡兩個 run step 抽出來，
# 對每個 tag 模擬一次 Actions run（clone → checkout tag → 執行 step）。不會連到 GitHub，
# 也不會動到使用者自己的 git 設定（GIT_CONFIG_GLOBAL 指向暫存檔）。
# 全部通過會刪掉暫存目錄；失敗或設 KEEP_SANDBOX=1 時保留，方便看 runs/*.log。
set -uo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
REPO="${1:-$(cd "$HERE/../.." && pwd)}"
T="$(mktemp -d "${TMPDIR:-/tmp}/update-changelog-test.XXXX")"
BR=docs/update-changelog
PASS=0; FAIL=0

mkdir -p "$T/bin" "$T/state/prmap" "$T/runs"
printf '#!/bin/bash\nexec python3 -I %q "$@"\n' "$HERE/fake-gh.py" > "$T/bin/gh"
chmod +x "$T/bin/gh"

export GIT_CONFIG_GLOBAL="$T/gitconfig"   # 不動到使用者自己的 git 設定
export FAKE_GH_STATE="$T/state" FAKE_ORIGIN="$T/origin.git"
git config --global user.name tester; git config --global user.email tester@example.com
git config --global init.defaultBranch master; git config --global advice.detachedHead false
git config --global commit.gpgsign false; git config --global tag.gpgsign false

# 從 workflow YAML 抽出 run step，測的就是實際檔案內容
ruby -ryaml -e '
  steps = YAML.load_file(ARGV[0])["jobs"]["update-changelog"]["steps"]
  File.write(ARGV[1], steps.find { |s| s["name"] == "Update changelog on shared branch" }["run"])
' "$REPO/.github/workflows/update-changelog.yml" "$T/step-update.sh" 2>/dev/null
if [ ! -s "$T/step-update.sh" ]; then
  echo "❌ 無法從 workflow 抽出 run step（需要 ruby）"; exit 1
fi
echo '[]' > "$T/state/prs.json"

# ---------- 建立假的 origin ----------
git init -q --bare "$T/origin.git"
git clone -q "$T/origin.git" "$T/seed" 2>/dev/null
cd "$T/seed"
mkdir -p scripts packages/coin-foo packages/coin-bar packages/coin-qux packages/core
cp "$REPO/scripts/update_changelog.sh" scripts/
printf '# Changelog\n\n## 2.0.9\n- old foo (#1)\n' > packages/coin-foo/CHANGELOG.md
# 模擬 master 現況：舊流程把 core 的 beta 直接寫在 ## 2.1.0 底下（新流程不回頭修改）
printf '# Changelog\n\n## 2.1.0\n- feat(core): old beta change (#5)\n\n## 2.0.12\n- fix(core): released (#4)\n' > packages/core/CHANGELOG.md
touch packages/coin-bar/package.json packages/coin-qux/package.json
git add -A && git commit -qm init && git push -q origin master

make_tag() { # make_tag <tag> <pr number>
  cd "$T/seed" && git checkout -q master && git pull -q --rebase origin master
  git commit -q --allow-empty -m "feat: change for $1 (#$2)"
  git tag "$1" && git push -q origin master "refs/tags/$1"
  echo "- feat: change for $1 (#$2)" > "$T/state/prmap/$(git rev-parse HEAD)"
}

RUN_N=0
STEP_SCRIPT="$T/step-update.sh"
run_wf() { RUN_N=$((RUN_N + 1)); run_at "$RUN_N" "$1"; }
run_at() { # run_at <編號> <tag>  ── 模擬一次 Actions run（checkout tag → 兩個 step）
  local d="$T/runs/$1"; shift
  git clone -q "$T/origin.git" "$d" 2>/dev/null
  ( cd "$d" && { git checkout -q "refs/tags/$1" 2>/dev/null || git checkout -q master; }
    export PATH="$T/bin:$PATH" GITHUB_REF_NAME="$1" GITHUB_REPOSITORY=fake/repo \
           CHANGELOG_BRANCH="$BR" BASE_BRANCH=master
    bash --noprofile --norc -eo pipefail "$STEP_SCRIPT" ) > "$d.log" 2>&1
  local rc=$?; echo "$rc" > "$d.rc"; return $rc
}

set_pr_state() { # 把自己開著的 PR 標成 MERGED/CLOSED，headRefOid 凍結在目前分支
  local sha; sha=$(git ls-remote --heads "$T/origin.git" "$BR" | cut -f1)
  jq --arg s "$1" --arg sha "$sha" \
    'map(if .state == "OPEN" and (.cross | not) then .state = $s | .headRefOid = $sha else . end)' \
    "$T/state/prs.json" > "$T/state/prs.tmp" && mv "$T/state/prs.tmp" "$T/state/prs.json"
}
merge_open_pr() { # 模擬在 GitHub 上 merge（保留分支，模擬沒開自動刪分支的最壞情況）
  cd "$T/seed" && git checkout -q master && git pull -q --rebase origin master && git fetch -q origin
  git merge -q --no-ff -m "Merge changelog PR" "origin/$BR" && git push -q origin master
  set_pr_state MERGED
}
add_fork_pr() { # 外部 fork 開了 head 同名的 PR
  local n; n=$(( $(jq 'map(.number) | max // 0' "$T/state/prs.json") + 1 ))
  jq --argjson n "$n" --arg h "$BR" \
    '. + [{number: $n, head: $h, base: "master", state: "OPEN", cross: true, headRefOid: "f0f0f0"}]' \
    "$T/state/prs.json" > "$T/state/prs.tmp" && mv "$T/state/prs.tmp" "$T/state/prs.json"
}

file_on_branch() { git -C "$T/seed" fetch -q origin; git -C "$T/seed" show "origin/$BR:$1" 2>/dev/null; }
branch_ahead()   { git -C "$T/seed" fetch -q origin; git -C "$T/seed" rev-list --count "origin/master..origin/$BR"; }
branch_tip()     { git ls-remote --heads "$T/origin.git" "$BR" | cut -f1; }
own_open_prs()   { jq '[.[] | select(.state=="OPEN" and (.cross | not))] | length' "$T/state/prs.json"; }
own_prs()        { jq '[.[] | select(.cross | not)] | length' "$T/state/prs.json"; }
retries()        { cat "$@" | grep -cE '── Attempt ([2-9]|[1-9][0-9])/'; }
rcs()            { local s=""; for i in $(seq "$1" "$2"); do s+=$(cat "$T/runs/$i.rc"); done; echo "$s"; }
zeros()          { printf '0%.0s' $(seq 1 "$1"); }
# 分支上不是經由 API 建立（= 沒有簽章）的 commit 數；fake-gh 把 API 建的 commit 的 committer 設成 GitHub
unsigned()       { git -C "$T/seed" fetch -q origin; git -C "$T/seed" log --format=%cn "origin/master..origin/$BR" | grep -cvx GitHub; }

check() { # check <描述> <實際> <預期>
  if [ "$2" = "$3" ]; then PASS=$((PASS + 1)); echo "  ✅ $1"
  else FAIL=$((FAIL + 1)); echo "  ❌ $1（預期 [$3]，實際 [$2]）"; fi
}
has()   { grep -qxF -- "$2" <<< "$1" && echo yes || echo no; }
block() { awk -v h="$2" '$0 == h { on = 1; next } on && /^## / { on = 0 } on' <<< "$1"; } # 某個標題底下的內容
count() { grep -cxF -- "$2" <<< "$1"; }

# ---------- 情境 ----------
echo "① 第一個 tag（beta）：建立分支 + 草稿 PR"
make_tag @coolwallet/foo@2.1.0-beta.0 10
run_wf @coolwallet/foo@2.1.0-beta.0; check "run 成功" $? 0
c=$(file_on_branch packages/coin-foo/CHANGELOG.md)
check "標題是 tag 的版號 ## 2.1.0-beta.0" "$(has "$c" '## 2.1.0-beta.0')" yes
check "沒有寫成正式版 ## 2.1.0" "$(has "$c" '## 2.1.0')" no
check "開了 1 個 PR" "$(own_prs)" 1
check "PR 是草稿" "$(jq -r '.[0].draft' "$T/state/prs.json")" true
check "分支上的 commit 都經由 API 建立（有簽章）" "$(unsigned)" 0

echo "② 另一個套件的 tag：沿用同一分支，不開新 PR"
make_tag @coolwallet/bar@1.0.1 11
run_wf @coolwallet/bar@1.0.1; check "run 成功" $? 0
check "分支領先 master 2 個 commit" "$(branch_ahead)" 2
check "bar 建立新 CHANGELOG" "$(has "$(file_on_branch packages/coin-bar/CHANGELOG.md)" '- feat: change for @coolwallet/bar@1.0.1 (#11)')" yes
check "還是只有 1 個 PR" "$(own_prs)" 1

echo "③ 同一個 tag 重跑：沒有變更就略過"
run_wf @coolwallet/foo@2.1.0-beta.0; check "run 成功" $? 0
check "分支 commit 數不變" "$(branch_ahead)" 2
check "log 顯示沒有變更" "$(grep -c '沒有變更' "$T/runs/$RUN_N.log")" 1

echo "④ 正式版 tag：另開 ## 2.1.0，不回頭修改 beta 區塊"
make_tag @coolwallet/foo@2.1.0 12
run_wf @coolwallet/foo@2.1.0; check "run 成功" $? 0
c=$(file_on_branch packages/coin-foo/CHANGELOG.md)
check "新增 ## 2.1.0" "$(has "$c" '## 2.1.0')" yes
check "## 2.1.0-beta.0 還在" "$(has "$c" '## 2.1.0-beta.0')" yes
check "正式版項目在 ## 2.1.0 底下" "$(block "$c" '## 2.1.0' | grep -c '(#12)$')" 1
check "beta 項目仍在 ## 2.1.0-beta.0 底下" "$(block "$c" '## 2.1.0-beta.0' | grep -c '(#10)$')" 1
check "新區塊在最上面" "$(grep -m1 '^## ' <<< "$c")" '## 2.1.0'

echo "⑤ PR merge 後（分支沒刪）：下個 tag 從 master 重開分支 + 新 PR"
merge_open_pr
make_tag @coolwallet/bar@1.0.2 13
run_wf @coolwallet/bar@1.0.2; check "run 成功" $? 0
check "新分支只領先 master 1 個 commit" "$(branch_ahead)" 1
check "總共 2 個 PR" "$(own_prs)" 2
check "只有 1 個開著" "$(own_open_prs)" 1
check "log 顯示從 master 重開" "$(grep -c '從 master 建立新分支' "$T/runs/$RUN_N.log")" 1

echo "⑥ 同時 3 個 tag 並行"
make_tag @coolwallet/foo@2.1.1-beta.0 14
make_tag @coolwallet/qux@0.1.0 15
make_tag @coolwallet/bar@1.0.3-beta.0 16
start=$RUN_N; RUN_N=$((RUN_N + 3))
run_at $((start + 1)) @coolwallet/foo@2.1.1-beta.0 &
run_at $((start + 2)) @coolwallet/qux@0.1.0 &
run_at $((start + 3)) @coolwallet/bar@1.0.3-beta.0 &
wait
check "3 個 run 都成功" "$(rcs $((start + 1)) $RUN_N)" 000
check "分支領先 master 4 個 commit（⑤ 的 1 + 3）" "$(branch_ahead)" 4
check "foo 的 PR 沒被覆蓋" "$(has "$(file_on_branch packages/coin-foo/CHANGELOG.md)" '- feat: change for @coolwallet/foo@2.1.1-beta.0 (#14)')" yes
check "qux 的 PR 沒被覆蓋" "$(has "$(file_on_branch packages/coin-qux/CHANGELOG.md)" '- feat: change for @coolwallet/qux@0.1.0 (#15)')" yes
c=$(file_on_branch packages/coin-bar/CHANGELOG.md)
check "bar 的 PR 沒被覆蓋" "$(has "$c" '- feat: change for @coolwallet/bar@1.0.3-beta.0 (#16)')" yes
check "⑤ 的 bar PR 也還在" "$(has "$c" '- feat: change for @coolwallet/bar@1.0.2 (#13)')" yes
check "仍然只有 1 個開著的 PR" "$(own_open_prs)" 1
echo "  ℹ️ 推送重試次數：$(retries "$T"/runs/$((start + 1)).log "$T"/runs/$((start + 2)).log "$T"/runs/$((start + 3)).log)"

echo "⑦ PR merge 且分支被刪除後，3 個 tag 同時進來（同時建分支、同時開 PR）"
merge_open_pr
git -C "$T/seed" push -q origin --delete "$BR"
make_tag @coolwallet/foo@2.1.2 17
make_tag @coolwallet/qux@0.1.1 18
make_tag @coolwallet/bar@1.0.4 19
start=$RUN_N; RUN_N=$((RUN_N + 3))
run_at $((start + 1)) @coolwallet/foo@2.1.2 &
run_at $((start + 2)) @coolwallet/qux@0.1.1 &
run_at $((start + 3)) @coolwallet/bar@1.0.4 &
wait
check "3 個 run 都成功" "$(rcs $((start + 1)) $RUN_N)" 000
check "新分支領先 master 3 個 commit" "$(branch_ahead)" 3
check "只多開 1 個 PR（總共 3 個）" "$(own_prs)" 3
check "只有 1 個開著" "$(own_open_prs)" 1

echo "⑧ 既有資料：master 的 core 已把 beta 寫成 ## 2.1.0，不回頭修改"
make_tag @coolwallet/core@2.1.0-beta.7 21
run_wf @coolwallet/core@2.1.0-beta.7; check "run 成功" $? 0
c=$(file_on_branch packages/core/CHANGELOG.md)
check "新增 ## 2.1.0-beta.7 區塊" "$(block "$c" '## 2.1.0-beta.7' | grep -c '(#21)$')" 1
check "既有 ## 2.1.0 沒被改名" "$(block "$c" '## 2.1.0' | grep -c '(#5)$')" 1
make_tag @coolwallet/core@2.1.0 22
run_wf @coolwallet/core@2.1.0; check "正式版 run 成功" $? 0
c=$(file_on_branch packages/core/CHANGELOG.md)
check "只有一個 ## 2.1.0" "$(count "$c" '## 2.1.0')" 1
check "正式版項目加進既有 ## 2.1.0" "$(block "$c" '## 2.1.0' | grep -c '(#22)$')" 1
check "## 2.1.0-beta.7 沒被動到" "$(block "$c" '## 2.1.0-beta.7' | grep -c '(#21)$')" 1
check "## 2.0.12 沒被動到" "$(has "$c" '## 2.0.12')" yes

echo "⑨ 不同版本的區塊可以列同一個 PR（例如 beta.1、beta.2 打在同一個 PR 的 commit 上）"
make_tag @coolwallet/core@2.2.0-beta.1 23
make_tag @coolwallet/core@2.2.0-beta.2 24
echo "- feat: change for @coolwallet/core@2.2.0-beta.1 (#23)" > "$T/state/prmap/$(git -C "$T/seed" rev-parse HEAD)"
run_wf @coolwallet/core@2.2.0-beta.1; check "beta.1 run 成功" $? 0
run_wf @coolwallet/core@2.2.0-beta.2; check "beta.2 run 成功" $? 0
c=$(file_on_branch packages/core/CHANGELOG.md)
check "## 2.2.0-beta.1 有 #23" "$(block "$c" '## 2.2.0-beta.1' | grep -c '(#23)$')" 1
check "## 2.2.0-beta.2 也有 #23" "$(block "$c" '## 2.2.0-beta.2' | grep -c '(#23)$')" 1
run_wf @coolwallet/core@2.2.0-beta.2; check "重跑 run 成功" $? 0
check "重跑同一個 tag 不會重複寫入" "$(block "$(file_on_branch packages/core/CHANGELOG.md)" '## 2.2.0-beta.2' | grep -c '(#23)$')" 1

echo "⑩ 查 PR 的 API 失敗：run 要失敗，不能靜默跳過"
tip=$(branch_tip)
make_tag @coolwallet/qux@0.1.2 24
touch "$T/state/api_fail"
run_wf @coolwallet/qux@0.1.2; check "run 失敗" $? 1
rm "$T/state/api_fail"
check "分支沒有被改動" "$(branch_tip)" "$tip"
check "log 有錯誤訊息" "$(grep -c '查詢 .* 對應的 PR 失敗' "$T/runs/$RUN_N.log")" 1

echo "⑪ 外部 fork 開了同名 head 的 PR：不能被它卡住"
merge_open_pr
add_fork_pr
make_tag @coolwallet/qux@0.1.3 25
run_wf @coolwallet/qux@0.1.3; check "run 成功" $? 0
check "仍然從 master 重開（不被 fork 的 OPEN PR 誤導）" "$(grep -c '從 master 建立新分支' "$T/runs/$RUN_N.log")" 1
check "自己的 PR 有開出來" "$(own_open_prs)" 1
check "新分支只領先 master 1 個 commit" "$(branch_ahead)" 1

echo "⑫ PR merge 的同時有 run 推了新 commit：重開分支並只搬新 commit"
make_tag @coolwallet/bar@1.0.5 26
run_wf @coolwallet/bar@1.0.5 >/dev/null
merge_open_pr                                  # headRefOid 凍結在這裡
make_tag @coolwallet/qux@0.1.4 40
cd "$T/seed" && git fetch -q origin && git checkout -q -B late "origin/$BR"
printf '\n- feat: change for @coolwallet/qux@0.1.4 (#40)\n' >> packages/coin-qux/CHANGELOG.md
git commit -qam "docs: update changelog for @coolwallet/qux@0.1.4" && git push -q origin "late:refs/heads/$BR"
make_tag @coolwallet/foo@2.1.3 27
run_wf @coolwallet/foo@2.1.3; check "run 成功" $? 0
check "log 顯示重開並搬 commit" "$(grep -c '從 master 重開並搬過去' "$T/runs/$RUN_N.log")" 1
check "搬來的項目和這次的合成 1 個 commit" "$(branch_ahead)" 1
msg=$(git -C "$T/seed" log -1 --format=%B "origin/$BR")
check "commit message 列出這次的 tag" "$(has "$msg" 'docs: update changelog for @coolwallet/foo@2.1.3')" yes
check "commit message 也列出搬來的 tag（下次 replay 才找得回）" "$(has "$msg" 'docs: update changelog for @coolwallet/qux@0.1.4')" yes
check "搬來的項目還在" "$(grep -c '(#40)' <<< "$(file_on_branch packages/coin-qux/CHANGELOG.md)")" 1
check "開了新 PR，只有 1 個開著" "$(own_open_prs)" 1

echo "⑬ 一次 12 個 tag 並行（模擬 beta-publish 大量發版）"
pkgs=(foo bar qux); start=$RUN_N
api_commits_before=$(grep -c 'git/commits --input' "$T/state/calls.log")
for i in $(seq 1 12); do make_tag "@coolwallet/${pkgs[$((i % 3))]}@3.0.$i" $((100 + i)); done
before=$(branch_ahead)
for i in $(seq 1 12); do run_at $((start + i)) "@coolwallet/${pkgs[$((i % 3))]}@3.0.$i" & done
wait; RUN_N=$((start + 12))
check "12 個 run 都成功" "$(rcs $((start + 1)) $RUN_N)" "$(zeros 12)"
check "分支多了 12 個 commit" "$(( $(branch_ahead) - before ))" 12
all=$(for p in coin-foo coin-bar coin-qux; do file_on_branch packages/$p/CHANGELOG.md; done)
check "12 筆項目都在" "$(grep -cE '\(#1(0[1-9]|1[0-2])\)$' <<< "$all")" 12
check "仍然只有 1 個開著的 PR" "$(own_open_prs)" 1
check "分支上的 commit 都有簽章（含 ⑫ 搬過來的）" "$(unsigned)" 0
logs=(); for i in $(seq $((start + 1)) $RUN_N); do logs+=("$T/runs/$i.log"); done
api_commits=$(( $(grep -c 'git/commits --input' "$T/state/calls.log") - api_commits_before ))
# 建物件前會先比對分支：重試時分支已被別的 run 更新，就不會白建 tree / commit
check "有 run 在建物件前就發現分支已更新" "$(cat "${logs[@]}" | grep -c '分支已被其他 run 更新' | awk '{print ($1 > 0) ? "yes" : "no"}')" yes
echo "  ℹ️ 推送重試次數：$(retries "${logs[@]}")，API 建 commit $api_commits 次，單一 run 最多嘗試 $(cat "${logs[@]}" | grep -oE 'Attempt [0-9]+' | awk '{print $2}' | sort -n | tail -1) 次"

echo "⑭ 一直推不上去：用完重試次數要失敗"
touch "$T/state/ref_fail"   # updateRefs 一律被拒
tip=$(branch_tip)
sed 's/^\( *\)MAX_ATTEMPTS=30$/\1MAX_ATTEMPTS=2/' "$T/step-update.sh" > "$T/step-update-short.sh"
STEP_SCRIPT="$T/step-update-short.sh"
make_tag @coolwallet/qux@0.1.9 28
run_wf @coolwallet/qux@0.1.9; check "run 失敗" $? 1
check "log 顯示推送失敗" "$(grep -c '推送失敗 2 次' "$T/runs/$RUN_N.log")" 1
check "分支沒有被改動" "$(branch_tip)" "$tip"
STEP_SCRIPT="$T/step-update.sh"; rm "$T/state/ref_fail"

echo "⑮ 不合法的 ref（例如在 master 上手動觸發）要直接失敗"
run_wf master; check "run 失敗" $? 1
check "有錯誤訊息" "$(grep -c '::error::' "$T/runs/$RUN_N.log")" 1

echo "⑯ PR close 的同時有 run 推了新 commit：從 tag 重新產生，不帶回被 close 的項目"
make_tag @coolwallet/foo@4.0.0-beta.0 200
run_wf @coolwallet/foo@4.0.0-beta.0 >/dev/null
set_pr_state CLOSED                            # headRefOid 凍結在這裡
make_tag @coolwallet/foo@4.0.0-beta.1 201
cd "$T/seed" && git fetch -q origin && git checkout -q -B race "origin/$BR"
# 模擬在 close 前看到 OPEN 的 run：接在被 close 的 PR 的 commit 後面加了新區塊
awk 'NR == 3 { print "## 4.0.0-beta.1"; print "- feat: change for @coolwallet/foo@4.0.0-beta.1 (#201)"; print "" } { print }' \
  packages/coin-foo/CHANGELOG.md > x && mv x packages/coin-foo/CHANGELOG.md
git commit -qam "docs: update changelog for @coolwallet/foo@4.0.0-beta.1"
# 手動改到被 close 的 PR 的項目：沒有 tag 可重新產生，只能略過
sed -i.bak 's/(#200)$/(#200) edited/' packages/coin-foo/CHANGELOG.md && rm packages/coin-foo/CHANGELOG.md.bak
git commit -qam "docs: manual edit" && git push -q origin "race:refs/heads/$BR"
make_tag @coolwallet/foo@4.0.0-beta.2 202
run_wf @coolwallet/foo@4.0.0-beta.2; check "run 成功" $? 0
check "log 顯示從 tag 重新產生" "$(grep -c '從 @coolwallet/foo@4.0.0-beta.1 重新產生' "$T/runs/$RUN_N.log")" 1
check "無法重新產生的 commit 有警告" "$(grep -c '::warning::無法搬移' "$T/runs/$RUN_N.log")" 1
c=$(file_on_branch packages/coin-foo/CHANGELOG.md)
check "close 前推的項目有搬過來" "$(block "$c" '## 4.0.0-beta.1' | grep -c '(#201)$')" 1
check "這次的項目也在" "$(block "$c" '## 4.0.0-beta.2' | grep -c '(#202)$')" 1
check "被 close 的 PR 的項目沒有帶過來" "$(grep -c '(#200)' <<< "$c")" 0
check "分支只領先 master 1 個 commit" "$(branch_ahead)" 1
check "搬過來的 commit 也有簽章" "$(unsigned)" 0
check "開了新 PR，只有 1 個開著" "$(own_open_prs)" 1
make_tag @coolwallet/bar@4.0.1 203
run_wf @coolwallet/bar@4.0.1; check "下一個 run 不會卡住" $? 0

echo "⑰ PR 標題含反斜線：原樣寫進 changelog"
make_tag @coolwallet/qux@0.2.1-beta.0 301
printf '%s\n' '- fix: handle \n and \t in memo (#301)' > "$T/state/prmap/$(git -C "$T/seed" rev-parse HEAD)"
make_tag @coolwallet/qux@0.2.1-beta.1 302
printf '%s\n' '- fix: escape C:\path\to (#302)' > "$T/state/prmap/$(git -C "$T/seed" rev-parse HEAD)"
run_wf @coolwallet/qux@0.2.1-beta.0; check "新區塊 run 成功" $? 0
# 模擬區塊已存在（例如重跑前有人先寫了）：走「插進既有區塊」的路徑
cd "$T/seed" && git fetch -q origin && git checkout -q -B existing "origin/$BR"
awk 'NR == 3 { print "## 0.2.1-beta.1"; print "- old (#300)"; print "" } { print }' \
  packages/coin-qux/CHANGELOG.md > x && mv x packages/coin-qux/CHANGELOG.md
git commit -qam "docs: existing block" && git push -q origin "existing:refs/heads/$BR"
run_wf @coolwallet/qux@0.2.1-beta.1; check "既有區塊 run 成功" $? 0
c=$(file_on_branch packages/coin-qux/CHANGELOG.md)
check "新區塊的標題沒被轉譯" "$(has "$c" '- fix: handle \n and \t in memo (#301)')" yes
check "既有區塊的標題沒被轉譯" "$(has "$c" '- fix: escape C:\path\to (#302)')" yes

echo "⑱ 沿用的分支上 script 不同：用的是這次 tag 的 script"
cd "$T/seed" && git fetch -q origin && git checkout -q -B oldscript "origin/$BR"
printf '#!/bin/bash\necho "舊 script"; exit 3\n' > scripts/update_changelog.sh
git commit -qam "chore: old script on branch" && git push -q origin "oldscript:refs/heads/$BR"
make_tag @coolwallet/bar@4.0.2 304
run_wf @coolwallet/bar@4.0.2; check "run 成功" $? 0
check "沒有跑到分支上的舊 script" "$(grep -c '舊 script' "$T/runs/$RUN_N.log")" 0
check "項目有寫進去" "$(has "$(file_on_branch packages/coin-bar/CHANGELOG.md)" '- feat: change for @coolwallet/bar@4.0.2 (#304)')" yes

echo
echo "結果：$PASS 通過 / $FAIL 失敗"
cd "$REPO"
if [ "$FAIL" -eq 0 ] && [ "${KEEP_SANDBOX:-0}" != 1 ]; then
  rm -rf "$T"
else
  echo "sandbox：$T（runs/*.log 是每次 run 的輸出，state/prs.json 是假 PR 狀態）"
fi
[ "$FAIL" -eq 0 ]
