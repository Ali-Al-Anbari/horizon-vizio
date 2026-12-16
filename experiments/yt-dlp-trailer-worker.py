import json
import os
import re
import sys
import time
from urllib.parse import parse_qs, urlsplit

started = time.monotonic()
from yt_dlp import YoutubeDL  # Include the import in worker initialization time.
from yt_dlp.globals import plugin_dirs


class Logger:
    providers = None

    def debug(self, message):
        match = re.search(r"Solving JS challenges using (\S+)", message)
        if match:
            self.solvers.append(match[1])
        if "JS Challenge Providers:" in message:
            self.providers = message.split("JS Challenge Providers:", 1)[1].strip()
        if "ytdlp-jsc" in message and "Error solving" in message:
            self.plugin_error = re.sub(r"https?://\S+", "[URL]", message.splitlines()[0])

    warning = error = debug


def send(payload):
    print(json.dumps(payload), flush=True)


logger = Logger()
plugin_path = os.environ.get("TRAILER_YTDLP_PLUGINS")
plugin_dirs.value = [plugin_path] if plugin_path else []
hls = os.environ.get("TRAILER_YTDLP_HLS") == "1"
with YoutubeDL({
    "logger": logger,
    "skip_download": True,
    "noplaylist": True,
    "check_formats": False,
    "socket_timeout": 5,
    "retries": 0,
    "extractor_retries": 0,
    "js_runtimes": {"node": {}},
    "extractor_args": {"youtube": {
        **({"player_client": ["web_safari"], "skip": ["dash", "translated_subs"]} if hls
           else {"skip": ["hls", "dash", "translated_subs"]}),
    }},
    "format": "b[protocol^=m3u8][vcodec^=avc1][acodec^=mp4a]" if hls
    else "b[ext=mp4][protocol=https][vcodec^=avc1][acodec^=mp4a]",
}) as resolver:
    send({"initMs": round((time.monotonic() - started) * 1000)})
    for line in sys.stdin:
        began = time.monotonic()
        logger.solvers = []
        logger.plugin_error = None
        try:
            video_id = json.loads(line)
            if not isinstance(video_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
                raise ValueError("Invalid video ID")
            info = resolver.extract_info(f"https://www.youtube.com/watch?v={video_id}", download=False)
            url = urlsplit(info["manifest_url"] if hls else info["url"])
            expiry_field = parse_qs(url.query).get("expire") or re.findall(r"/expire/(\d+)", url.path)
            expiry = int(expiry_field[0]) if expiry_field else 0
            if (url.scheme != "https" or not (url.hostname or "").endswith(".googlevideo.com")
                    or url.username or url.password or url.port or expiry < time.time() + 60):
                raise ValueError("Invalid media URL")
            wait = max(0, (info.get("available_at") or 0) - time.time())
            if wait > 7:
                raise ValueError("Media availability exceeds lab timeout")
            time.sleep(wait)
            send({"id": video_id, "url": url.geturl(), "expiresAt": expiry * 1000, "hls": hls,
                  "resolveMs": round((time.monotonic() - began) * 1000),
                  "availabilityWaitMs": round(wait * 1000), "solvers": logger.solvers,
                  "providers": logger.providers, "pluginError": logger.plugin_error})
        except Exception as error:
            send({"failure": re.sub(r"https?://\S+", "[URL]", str(error)),
                  "attemptMs": round((time.monotonic() - began) * 1000), "solvers": logger.solvers,
                  "providers": logger.providers, "pluginError": logger.plugin_error})
