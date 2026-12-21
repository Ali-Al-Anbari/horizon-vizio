// Static player files for requests arriving through the Watch /lab service binding, and the blank
// caption track providers are given so their own captions stay off.
export default {
  fetch(request, env) {
    const path = new URL(request.url).pathname;
    if (path === "/empty.vtt") {
      return new Response("WEBVTT\n\n99:00:00.000 --> 99:00:01.000\n.\n", {
        status: 200,
        headers: {
          "Content-Type": "text/vtt; charset=utf-8",
          "Access-Control-Allow-Origin": "*",
          "Cache-Control": "public, max-age=3600",
        },
      });
    }
    return env.ASSETS && !path.startsWith("/media/") ? env.ASSETS.fetch(request) : new Response("Not found", { status: 404 });
  },
};
