#!/usr/bin/env python3
"""Muhra HQ storage files (task attachments, thumbnails): copy every file out, or put them back.

  python3 scripts/db/files.py backup  OUT_DIR       needs DB_URL, SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY
  python3 scripts/db/files.py restore FILES_DIR     needs SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY (of the target)

backup writes OUT_DIR/<bucket>/<path> plus OUT_DIR/manifest.tsv (bucket, path, bytes, type) and fails if any
file is missing or a different size. The database backup already holds the buckets and file records;
restore uploads the bytes into a project whose database was restored first.
Prints counts only, never file names (the repository's run logs are public).
"""
import os, subprocess, sys, urllib.parse, urllib.request, concurrent.futures as cf

def env(k):
    v = os.environ.get(k)
    if not v: sys.exit(f'{k} is not set')
    return v

def url_for(base, bucket, name, kind='object'):
    q = lambda s: urllib.parse.quote(s, safe='/')
    return f"{base.rstrip('/')}/storage/v1/{kind}/{q(bucket)}/{q(name)}"

def backup(out):
    base, key, db = env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY'), env('DB_URL')
    rows = subprocess.run(['psql', db, '-X', '-q', '-At', '-F', '\t', '-c',
        "select bucket_id, name, coalesce((metadata->>'size')::bigint, -1), coalesce(metadata->>'mimetype', 'application/octet-stream') from storage.objects "
        "where name not like '%/.emptyFolderPlaceholder' order by 1, 2"],
        check=True, capture_output=True, text=True).stdout.splitlines()
    files = [r.split('\t') for r in rows if r]
    def get(f):
        bucket, name, size, _ = f
        dest = os.path.join(out, bucket, name)
        if os.path.normpath(dest).startswith(os.path.normpath(out) + os.sep) is False:
            return f, 'bad path'
        os.makedirs(os.path.dirname(dest), exist_ok=True)
        req = urllib.request.Request(url_for(base, bucket, name, 'object/authenticated'), headers={'Authorization': 'Bearer ' + key, 'apikey': key})
        for attempt in range(3):
            try:
                with urllib.request.urlopen(req, timeout=120) as r, open(dest, 'wb') as fh:
                    while chunk := r.read(1 << 20): fh.write(chunk)
                got = os.path.getsize(dest)
                return f, None if int(size) < 0 or got == int(size) else f'size {got} != {size}'
            except Exception as e:
                err = type(e).__name__ + ' ' + str(getattr(e, 'code', ''))
        return f, err
    bad, total = [], 0
    with cf.ThreadPoolExecutor(8) as ex:
        for f, err in ex.map(get, files):
            if err: bad.append(err)
            else: total += os.path.getsize(os.path.join(out, f[0], f[1]))
    with open(os.path.join(out, 'manifest.tsv'), 'w') as m:
        for row in files: m.write('\t'.join(row) + '\n')
    print(f'files backup: {len(files) - len(bad)} of {len(files)} files, {total / 1e6:.0f} MB')
    if bad:
        print(f'{len(bad)} files failed: ' + ', '.join(sorted(set(bad)))[:300]); sys.exit(1)

def restore(src):
    base, key = env('SUPABASE_URL'), env('SUPABASE_SERVICE_ROLE_KEY')
    files = [l.rstrip('\n').split('\t') for l in open(os.path.join(src, 'manifest.tsv')) if l.strip()]
    def put(f):
        bucket, name, _, mime = f
        with open(os.path.join(src, bucket, name), 'rb') as fh: data = fh.read()
        req = urllib.request.Request(url_for(base, bucket, name), data=data, method='POST',
            headers={'Authorization': 'Bearer ' + key, 'apikey': key, 'x-upsert': 'true', 'Content-Type': mime})
        try:
            with urllib.request.urlopen(req, timeout=120): return None
        except Exception as e: return type(e).__name__ + ' ' + str(getattr(e, 'code', ''))
    with cf.ThreadPoolExecutor(8) as ex: errs = [e for e in ex.map(put, files) if e]
    print(f'files restore: {len(files) - len(errs)} of {len(files)} files uploaded')
    if errs: print('failed: ' + ', '.join(sorted(set(errs)))[:300]); sys.exit(1)

if __name__ == '__main__':
    if len(sys.argv) != 3 or sys.argv[1] not in ('backup', 'restore'): sys.exit(__doc__)
    (backup if sys.argv[1] == 'backup' else restore)(sys.argv[2])
