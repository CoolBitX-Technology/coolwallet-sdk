#!/usr/bin/env python3
"""假的 gh CLI：只實作 update-changelog workflow 用到的指令，狀態存在 $FAKE_GH_STATE。

pr list 會把符合條件的 PR 以 gh 的 JSON 形狀輸出，再交給真的 jq 跑 workflow 寫的 --jq，
所以 workflow 裡的 jq 運算式也會被測到。
"""
import fcntl
import json
import os
import subprocess
import sys

STATE = os.environ["FAKE_GH_STATE"]  # 目錄：prs.json、prmap/<sha>、api_fail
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

# gh api repos/<repo>/commits/<sha>/pulls --jq ...  → 直接輸出 jq 之後的結果
if args[0] == "api":
    if os.path.exists(os.path.join(STATE, "api_fail")):
        print("HTTP 502: Bad Gateway", file=sys.stderr)
        sys.exit(1)
    sha = args[1].split("/commits/")[1].split("/")[0]
    p = os.path.join(STATE, "prmap", sha)
    if os.path.exists(p):
        print(open(p).read().strip())
    sys.exit(0)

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
