#!/usr/bin/env python3
"""
发布任意本地 npm 包到公司 npm registry，并统一放在 @mitc scope 下。

使用示例：

  python scripts/publish_mitc_npm.py --package-dir path/to/pkg --name my-tool --dry-run
  python scripts/publish_mitc_npm.py --package-dir path/to/pkg --name @mitc/my-tool
  python scripts/publish_mitc_npm.py --package-dir path/to/pkg --name my-tool --version 1.2.3

首次真实发布前，先登录一次：

  npm login --registry=https://npm.vmic.xyz/

脚本会复制源码包到临时目录后再发布，因此不会修改原始 package.json。
临时目录中的 package.json 会被改写为 @mitc/<name> 和目标版本号。
"""

from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
import tempfile
from pathlib import Path


DEFAULT_REGISTRY = "https://npm.vmic.xyz/"
DEFAULT_SCOPE = "@mitc"


def fail(message: str) -> None:
    print(f"[失败] {message}", file=sys.stderr)
    raise SystemExit(1)


def run(command: list[str], cwd: Path, dry_run: bool = False) -> None:
    printable = " ".join(command)
    if dry_run:
        print(f"[预演] ({cwd}) {printable}")
        return

    print(f"[执行] ({cwd}) {printable}")
    completed = subprocess.run(command, cwd=str(cwd), text=True)
    if completed.returncode != 0:
        fail(f"命令执行失败，退出码 {completed.returncode}: {printable}")


def normalize_package_name(name: str, scope: str) -> str:
    value = name.strip()
    if not value:
        fail("包名不能为空。")

    if value.startswith("@"):
        expected_prefix = f"{scope}/"
        if not value.startswith(expected_prefix):
            fail(f"包名必须放在 {scope}/ 下，当前为: {value}")
        return value

    return f"{scope}/{value}"


def load_package_json(package_dir: Path) -> dict:
    package_json = package_dir / "package.json"
    if not package_json.is_file():
        fail(f"缺少 package.json: {package_json}")

    try:
        return json.loads(package_json.read_text(encoding="utf-8"))
    except json.JSONDecodeError as exc:
        fail(f"package.json 格式非法: {exc}")


def copy_to_staging(package_dir: Path, staging_root: Path) -> Path:
    target = staging_root / "package"

    def ignore(_dir: str, names: list[str]) -> set[str]:
        return {
            name
            for name in names
            if name in {".git", ".hg", ".svn", "node_modules", ".DS_Store"}
        }

    shutil.copytree(package_dir, target, symlinks=True, ignore=ignore)
    return target


def write_package_json(package_dir: Path, data: dict) -> None:
    package_json = package_dir / "package.json"
    package_json.write_text(
        json.dumps(data, ensure_ascii=False, indent=2) + "\n",
        encoding="utf-8",
    )


def assert_npm_available() -> None:
    if shutil.which("npm") is None:
        fail("当前 PATH 中找不到 npm，请先安装 Node.js/npm。")


def main() -> int:
    parser = argparse.ArgumentParser(
        description="发布本地 npm 包到 https://npm.vmic.xyz/，并强制使用 @mitc/ scope。"
    )
    parser.add_argument(
        "--package-dir",
        default=".",
        help="本地 npm 包目录，默认当前目录。",
    )
    parser.add_argument(
        "--name",
        required=True,
        help="目标包名。可填 'foo' 或 '@mitc/foo'；其他 scope 会被拒绝。",
    )
    parser.add_argument(
        "--version",
        help="可选版本号覆盖，只写入临时发布目录的 package.json，不修改源目录。",
    )
    parser.add_argument(
        "--registry",
        default=DEFAULT_REGISTRY,
        help=f"npm registry 地址，默认 {DEFAULT_REGISTRY}",
    )
    parser.add_argument(
        "--scope",
        default=DEFAULT_SCOPE,
        help=f"强制使用的 npm scope，默认 {DEFAULT_SCOPE}",
    )
    parser.add_argument(
        "--tag",
        default="latest",
        help="发布时使用的 npm dist-tag，默认 latest。",
    )
    parser.add_argument(
        "--access",
        choices=["public", "restricted"],
        help="可选的 npm publish 访问级别参数，适用于 scoped package。",
    )
    parser.add_argument(
        "--skip-whoami",
        action="store_true",
        help="跳过 'npm whoami' 登录检查。",
    )
    parser.add_argument(
        "--dry-run",
        action="store_true",
        help="只预览命令，不执行真实发布。",
    )
    args = parser.parse_args()

    assert_npm_available()

    package_dir = Path(args.package_dir).expanduser().resolve()
    if not package_dir.is_dir():
        fail(f"包目录不存在: {package_dir}")

    target_name = normalize_package_name(args.name, args.scope)
    source_package = load_package_json(package_dir)
    source_version = source_package.get("version")
    target_version = args.version or source_version
    if not target_version:
        fail("缺少包版本号。请设置 package.json.version，或传入 --version。")

    print(f"[信息] 源目录   : {package_dir}")
    print(f"[信息] 发布包   : {target_name}@{target_version}")
    print(f"[信息] Registry : {args.registry}")
    print(f"[信息] dist-tag : {args.tag}")

    if not args.skip_whoami:
        run(["npm", "whoami", f"--registry={args.registry}"], cwd=package_dir, dry_run=args.dry_run)

    with tempfile.TemporaryDirectory(prefix="mitc-npm-publish-") as temp_dir:
        staging_dir = copy_to_staging(package_dir, Path(temp_dir))
        staged_package = load_package_json(staging_dir)
        staged_package["name"] = target_name
        staged_package["version"] = target_version
        write_package_json(staging_dir, staged_package)

        print(f"[信息] 临时目录 : {staging_dir}")
        run(["npm", "pack", "--dry-run", f"--registry={args.registry}"], cwd=staging_dir)

        publish_command = [
            "npm",
            "publish",
            f"--registry={args.registry}",
            f"--tag={args.tag}",
        ]
        if args.access:
            publish_command.append(f"--access={args.access}")

        run(publish_command, cwd=staging_dir, dry_run=args.dry_run)

    print("[完成] 发布流程结束")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
