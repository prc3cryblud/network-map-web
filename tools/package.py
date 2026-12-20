"""Rebuild the single-file Docker Compose distribution from reviewed text sources."""
from pathlib import Path
import base64
import gzip
import hashlib
import io
import tarfile
import textwrap
import sys

root = Path(__file__).resolve().parents[1]
files = ['NetworkMap.csproj','Program.cs','Demo.cs','Model.cs','appsettings.json',
         'Migrations/Initial.cs','wwwroot/app.js','wwwroot/index.html',
         'wwwroot/logo.svg','wwwroot/style.css']

def compose():
    mem = io.BytesIO()
    with tarfile.open(fileobj=mem,mode='w',format=tarfile.USTAR_FORMAT) as tar:
        for name in files:
            data = (root/name).read_text(encoding='utf-8').encode('utf-8')
            info = tarfile.TarInfo(name)
            info.size = len(data)
            tar.addfile(info,io.BytesIO(data))
    with io.BytesIO() as data:
        with gzip.GzipFile(fileobj=data,mode='wb',mtime=0) as zipped:
            zipped.write(mem.getvalue())
        payload = data.getvalue()
    encoded = base64.b64encode(payload).decode('ascii')
    yaml = (root/'tools/compose.template').read_text(encoding='utf-8')
    return yaml.replace('@HASH@',hashlib.sha256(payload).hexdigest()).replace(
        '@SOURCE@','\n'.join('      '+line for line in textwrap.wrap(encoded,100)))

if __name__ == '__main__':
    path = root/'docker-compose.yml'
    if '--check' in sys.argv:
        # zlib builds on different platforms can produce different compressed bytes.
        original = path.read_text(encoding='utf-8')
        archive = original.split('    content: |\n',1)[1]
        payload = base64.b64decode(archive)
        digest = hashlib.sha256(payload).hexdigest()
        template = (root/'tools/compose.template').read_text(encoding='utf-8')
        assert template.replace('@HASH@',digest).replace('@SOURCE@',archive.rstrip()) == original
        with tarfile.open(fileobj=io.BytesIO(payload),mode='r:gz') as tar:
            assert tar.getnames() == files
            for name in files:
                assert tar.extractfile(name).read() == (root/name).read_bytes(), name
    else:
        path.write_bytes(compose().encode('utf-8'))
