# Production audio assets

This directory contains every `.m4a` file listed in `product-requirements.md` section 12, using the exact lowercase names from the server manifest.

The recordings were processed uniformly with FFmpeg: leading and trailing silence was trimmed while preserving short natural padding, loudness was normalized to approximately -18 LUFS with a -1.5 dB true-peak ceiling, and output was encoded as 48 kHz stereo AAC at 128 kbps. Production startup validates the complete manifest and exits on a missing or empty file.
