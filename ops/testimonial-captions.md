# Private testimonial captions

Run one pass on the private processing Mac with its existing Cloudflare login or a suitably scoped credential. Only Wrangler contacts Cloudflare. Speech recognition runs locally, transcribes the language people spoke, and uses the whole audio timeline. Reviewers should verify names, quantities, and unclear phrases against the video.

Use the installed Wrangler 4 executable, FFmpeg, FFprobe, and a Python environment containing faster-whisper and its bundled voice activity detector. Supply the path to an already downloaded multilingual CTranslate2 Whisper model (including model.bin and tokenizer.json). An English-only model is rejected. The command never installs or downloads a model.

Use absolute paths for scheduled jobs. Place the state directory on private, encrypted local storage outside any cloud sync or shared backup. Give the runner a dedicated directory with mode 0700. It creates this directory if it is missing.

```sh
"$WHISPER_PYTHON" -B "$APP/ops/testimonial-captions.py" \
  --config "$PRIVATE_CONFIG" \
  --wrangler "$APP/node_modules/.bin/wrangler" \
  --model "$LOCAL_MULTILINGUAL_MODEL" \
  --state-dir "$PRIVATE_STATE" \
  --ffprobe "$FFPROBE" --ffmpeg "$FFMPEG"
```

Set FFPROBE and FFMPEG to the installation's confined media executables when available. The source file immediately follows `-i` in both invocations. The final argument to FFmpeg is its output WAV. Both files are under the same private per-video directory. Decoder processes inherit only the path, locale, and temporary-directory settings. The decoder accepts MOV/MP4/3GP and Matroska/WebM input using the local file protocol.

A first pass covers the backlog. Running the same command again picks up new submissions. Use one host and the same state directory for all passes. A system scheduler such as launchd can run the command with a StartInterval. Supply absolute ProgramArguments, an explicit PATH containing Node, and the private configuration that defines the DB binding. No persistent server is needed. The file lock prevents concurrent passes on that host. An overlap prints `{"busy":true}` and exits successfully. Optional `--limit N` caps new attempts in that pass. Leave it unset for recurring sweeps so a persistently broken first file cannot hold up later submissions.

## Storage and retries

- The read-only D1 query selects only submission UUIDs from pending and accepted video:v1 rows in impression_answers. The original object key is exactly that UUID in openwork-private-testimonials.
- Each result is JSON at `testimonial-captions/v1/<uuid>.json` in the same private bucket, with version 1, the original language code, and timestamped text cues. No audio or a recording with no recognized speech produces `{"version":1,"language":"und","cues":[]}`. Empty or unreadable **files** remain pending for retry.
- A completed sidecar skips downloading or transcribing the original. Authentication, connection, and other storage errors never count as a missing caption. Because the Wrangler object command has no HEAD operation, the existence check streams only the small sidecar into the system's discard device.
- The runner checks eligibility again before and after uploading. If the row becomes ineligible during upload, or that final check fails, it discards only its just-generated caption track. It never deletes or modifies a source video. The review route enforces eligibility independently.
- Files from each attempt are removed on success, errors, and ordinary interruptions. A power loss or forced kill can leave data until the next run clears the reserved scratch directory before processing any uploads. The lock file contains no submission data.
- Standard output contains counts and error stages only. Exit 0 means success or another pass already running. Exit 1 means a failed operation and exit 130 means interrupted. For example, “lookup” requires checking R2 access, “list” requires checking D1 access, and “model” requires checking the local multilingual model. Keep raw CLI output, media, and transcript text out of shared logs.

## Offline verification

```sh
python3 -B "$APP/ops/test-testimonial-captions.py" -v
```

The tests generate synthetic videos in four formats, measure a deliberately delayed sound, simulate the private store, and interrupt a mock transfer. The Whisper call is simulated so this suite does not require cloud credentials or model weights.

## Reviewer playback

On the Testimonial reviews page, Pending and Approved both show available captions in the language spoken. Captions start on. Reviewers can turn them off using the player's CC control. An explicit message appears when no speech was detected. Captions share the original video's reviewer access.

The production Mac runs a pass every five minutes while the user session is active and the Mac is awake. If it is offline, the next successful pass picks up the backlog. The installed decoder wrappers in `private-captions/` restrict FFmpeg and FFprobe to local processing.
