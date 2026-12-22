#!/usr/bin/env python3
"""假的 gh CLI：只實作 update-changelog workflow 用到的指令，狀態存在 $FAKE_GH_STATE。

pr list 會把符合條件的 PR 以 gh 的 JSON 形狀輸出，再交給真的 jq 跑 workflow 寫的 --jq，
所以 workflow 裡的 jq 運算式也會被測到。

git/trees、git/commits、graphql updateRefs 直接寫進 $FAKE_ORIGIN 這個 bare repo，
updateRefs 的 beforeOid 用 git update-ref 的 old value 檢查，行為跟 GitHub 一樣是 atomic 的 lease。
"""
import fcntl
import json
import os
import subprocess
import sys

STATE = os.environ["FAKE_GH_STATE"]  # 目錄：prs.json、prmap/<sha>、api_fail、ref_fail
args = sys.argv[1:]


def opt(name, default=None):
    return args[args.index(name) + 1] if name in args else default


def remote_sha(branch):
    out = subprocess.run(
        ["git", "ls-remote", "--heads", os.environ["FAKE_ORIGIN"], branch],
        capture_output=True, text=True, check=True,
    ).stdout.split()
    return out[0] if out else ""


def with_prs(fn):
    path = os.path.join(STATE, "prs.json")
    with open(os.path.join(STATE, "lock"), "w") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        prs = json.load(open(path)) if os.path.exists(path) else []
        result = fn(prs)
        json.dump(prs, open(path, "w"), indent=2)
        return result


def run_jq(data, expr):
    if expr is None:
        print(json.dumps(data))
        return 0
    p = subprocess.run(["jq", "-r", expr], input=json.dumps(data), capture_output=True, text=True)
    sys.stdout.write(p.stdout)
    sys.stderr.write(p.stderr)
    return p.returncode


with open(os.path.join(STATE, "calls.log"), "a") as f:
    f.write("gh " + " ".join(args) + "\n")

def origin_git(*cmd, input=None, env=None):
    return subprocess.run(
        ["git", "-C", os.environ["FAKE_ORIGIN"], *cmd], input=input, capture_output=True,
        check=True, env={**os.environ, **(env or {})},
    ).stdout.decode().strip()


ZERO = "0" * 40
# API 建的 commit 由 GitHub 簽章，committer 會是 GitHub；帶了 author / committer 就不簽。
# 這裡用 committer 名稱標記「有沒有簽章」，讓測試檢查分支上的 commit 是否都經由 API 建立
SIGNED = {"GIT_AUTHOR_NAME": "github-actions[bot]",
          "GIT_AUTHOR_EMAIL": "41898282+github-actions[bot]@users.noreply.github.com",
          "GIT_COMMITTER_NAME": "GitHub", "GIT_COMMITTER_EMAIL": "noreply@github.com"}


def api(path, body):
    # GET repos/<repo>/commits/<sha>/pulls  → 直接輸出 jq 之後的結果
    if path.endswith("/pulls") and "/commits/" in path:
        if os.path.exists(os.path.join(STATE, "api_fail")):
            print("HTTP 502: Bad Gateway", file=sys.stderr)
            return 1
        p = os.path.join(STATE, "prmap", path.split("/commits/")[1].split("/")[0])
        if os.path.exists(p):
            print(open(p).read().strip())
        return 0
    if path == "graphql":
        return graphql(body)
    if path.count("/") == 2:  # GET repos/<owner>/<name>
        return run_jq({"node_id": "R_fake"}, opt("--jq"))
    if "/git/commits/" in path:  # GET repos/<repo>/git/commits/<sha>
        sha = path.rsplit("/", 1)[1]
        return run_jq({"sha": sha, "tree": {"sha": origin_git("rev-parse", sha + "^{tree}")}}, opt("--jq"))
    if path.endswith("/git/trees"):  # POST：base_tree + 檔案內容 → 新 tree
        index = os.path.join(STATE, f"index.{os.getpid()}")
        env = {"GIT_INDEX_FILE": index}
        try:
            origin_git("read-tree", body["base_tree"], env=env)
            for e in body["tree"]:
                if e.get("sha", "") is None:
                    origin_git("update-index", "--force-remove", e["path"], env=env)
                else:
                    blob = origin_git("hash-object", "-w", "--stdin", input=e["content"].encode())
                    origin_git("update-index", "--add", "--cacheinfo",
                               f'{e["mode"]},{blob},{e["path"]}', env=env)
            tree = origin_git("write-tree", env=env)
        finally:
            if os.path.exists(index):
                os.remove(index)
        return run_jq({"sha": tree}, opt("--jq"))
    if path.endswith("/git/commits"):  # POST
        env = {} if ("author" in body or "committer" in body) else SIGNED
        cmd = ["commit-tree", body["tree"]]
        for p in body["parents"]:
            cmd += ["-p", p]
        sha = origin_git(*cmd, "-F", "-", input=body["message"].encode(), env=env)
        return run_jq({"sha": sha}, opt("--jq"))
    print("fake gh: unsupported api " + path, file=sys.stderr)
    return 2


def graphql(body):
    if "updateRefs" not in body["query"]:
        print("fake gh: unsupported graphql", file=sys.stderr)
        return 2
    # 用 git update-ref --stdin 的 transaction：old value 不符就整批拒絕，跟 GitHub 的 beforeOid 一樣
    lines = ["start"]
    for u in body["variables"]["u"]:
        if u["afterOid"] == ZERO:
            lines.append(f'delete {u["name"]} {u["beforeOid"]}')
        else:
            lines.append(f'update {u["name"]} {u["afterOid"]} {u["beforeOid"]}')
    lines += ["prepare", "commit", ""]
    if os.path.exists(os.path.join(STATE, "ref_fail")):
        ok = False
    else:
        ok = subprocess.run(["git", "-C", os.environ["FAKE_ORIGIN"], "update-ref", "--stdin"],
                            input="\n".join(lines), capture_output=True, text=True).returncode == 0
    if not ok:
        # GitHub 被 lease 擋下時只回籠統的錯誤
        print(json.dumps({"errors": [{"message": "Something went wrong while executing your query."}]}))
        print("gh: Something went wrong while executing your query.", file=sys.stderr)
        return 1
    print(json.dumps({"data": {"updateRefs": {"clientMutationId": None}}}))
    return 0


if args[0] == "api":
    rest = [a for i, a in enumerate(args[1:], 1)
            if not a.startswith("-") and args[i - 1] not in ("-H", "--jq", "--input", "-f", "-F")]
    body = json.load(sys.stdin) if opt("--input") == "-" else None
    sys.exit(api(rest[0], body))

if args[:2] == ["pr", "list"]:
    head, base, state = opt("--head"), opt("--base"), opt("--state", "open")
    limit = int(opt("--limit", "30"))
    fields = opt("--json", "number").split(",")

    def q(prs):
        mine = [p for p in prs if p["head"] == head and (base is None or p["base"] == base)]
        if state == "open":
            mine = [p for p in mine if p["state"] == "OPEN"]
        mine.sort(key=lambda p: p["number"], reverse=True)  # gh 預設新的在前
        out = []
        for p in mine[:limit]:
            full = {
                "number": p["number"],
                "state": p["state"],
                "isCrossRepository": p.get("cross", False),
                # 開著的（非 fork）PR 的 headRefOid 會跟著分支最新 commit
                "headRefOid": (remote_sha(head) if p["state"] == "OPEN" and not p.get("cross")
                               else p["headRefOid"]),
            }
            out.append({k: full[k] for k in fields})
        return run_jq(out, opt("--jq"))

    sys.exit(with_prs(q))

if args[:2] == ["pr", "create"]:
    head = opt("-H")

    def c(prs):
        if any(p["head"] == head and p["state"] == "OPEN" and not p.get("cross") for p in prs):
            print(f"a pull request for branch \"{head}\" already exists", file=sys.stderr)
            return 1
        n = max([p["number"] for p in prs], default=0) + 1
        prs.append({"number": n, "head": head, "base": opt("-B"), "state": "OPEN",
                    "draft": "--draft" in args, "title": opt("-t"), "headRefOid": ""})
        print(f"https://github.com/fake/repo/pull/{n}")
        return 0

    sys.exit(with_prs(c))

print("fake gh: unsupported " + " ".join(args), file=sys.stderr)
sys.exit(2)
