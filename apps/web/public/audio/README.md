# Production audio assets

Place every `.m4a` file listed in `product-requirements.md` section 12 in this directory before building a production image. Files must use the exact lowercase names from the manifest, contain non-empty AAC-LC audio, and share a consistent voice, loudness, sample rate, channel layout, and trailing silence.

Production startup validates the complete manifest and exits on a missing or empty file. `README.md` only keeps this directory in version control; it is not a substitute for the recordings.
