#!/usr/bin/env python3
"""Upload an encrypted-at-rest offsite backup blob using the VM's managed identity.

No storage key or SAS token is stored on the VM: authentication uses the Azure
Instance Metadata Service (IMDS) OAuth2 token for https://storage.azure.com/,
and the system-assigned identity is granted Storage Blob Data Contributor on
the single `backups` container only.

Usage:
  backup-offsite.py --account <storage-account> --container <container> \
      --blob-name <name> --file <path> [--content-type <mime>]
"""
import argparse
import json
import sys
import urllib.request

import requests

IMDS_TOKEN_URL = (
    "http://169.254.169.254/metadata/identity/oauth2/token"
    "?api-version=2018-02-01&resource=https://storage.azure.com/"
)
BLOB_API_VERSION = "2020-10-02"


def managed_identity_token() -> str:
    req = urllib.request.Request(IMDS_TOKEN_URL, headers={"Metadata": "true"})
    with urllib.request.urlopen(req, timeout=10) as resp:
        data = json.loads(resp.read().decode("utf-8"))
    token = data.get("access_token")
    if not token:
        raise RuntimeError("IMDS returned no access_token")
    return token


def main() -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--account", required=True)
    parser.add_argument("--container", required=True)
    parser.add_argument("--blob-name", required=True)
    parser.add_argument("--file", required=True)
    parser.add_argument("--content-type", default="application/octet-stream")
    args = parser.parse_args()

    token = managed_identity_token()
    url = (
        f"https://{args.account}.blob.core.windows.net/"
        f"{args.container}/{args.blob_name}"
    )
    headers = {
        "Authorization": f"Bearer {token}",
        "x-ms-version": BLOB_API_VERSION,
        "x-ms-blob-type": "BlockBlob",
        "x-ms-meta-source": "spikeclip-staging-vm",
        "Content-Type": args.content_type,
    }
    with open(args.file, "rb") as fh:
        response = requests.put(url, data=fh, headers=headers, timeout=900)
    if response.status_code not in (201, 202):
        # Never print response bodies or headers that could echo credentials.
        print(
            f"Upload failed: HTTP {response.status_code} for {args.blob_name}",
            file=sys.stderr,
        )
        return 1
    print(f"OK: {args.container}/{args.blob_name} ({args.file})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
