import json
import re
import sys

from yt_dlp import YoutubeDL
from yt_dlp.globals import plugin_dirs


class QuietLogger:
    def debug(self, _message):
        pass

    warning = error = debug


plugin_dirs.value = []
with YoutubeDL({
    "logger": QuietLogger(), "skip_download": True, "noplaylist": True,
    "check_formats": "selected", "socket_timeout": 5, "retries": 0, "extractor_retries": 0,
    "js_runtimes": {"node": {}},
    "extractor_args": {"youtube": {"skip": ["hls", "dash", "translated_subs"]}},
    "format": "b[ext=mp4][protocol=https][vcodec^=avc1][acodec^=mp4a]",
}) as resolver:
    for line in sys.stdin:
        try:
            video_id = json.loads(line)
            if not isinstance(video_id, str) or not re.fullmatch(r"[A-Za-z0-9_-]{11}", video_id):
                raise ValueError("Invalid video ID")
            info = resolver.extract_info(f"https://www.youtube.com/watch?v={video_id}", download=False)
            reply = {"id": video_id, "url": info["url"], "availableAt": info.get("available_at") or 0}
        except Exception:
            reply = {"unavailable": True}
        print(json.dumps(reply), flush=True)
