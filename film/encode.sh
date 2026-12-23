#!/usr/bin/env bash
# Cut the rendered frames into 5 scroll chapters (MP4 + WebM, desktop + mobile) plus posters.
set -euo pipefail
cd "$(dirname "$0")/.."
OUT=site/media; mkdir -p $OUT
STARTS=(0 240 480 660 870); ENDS=(240 480 660 870 1080)
STILLS=(150 435 588 804 1035)
for v in desktop mobile; do
  for c in 0 1 2 3 4; do
    s=${STARTS[$c]}; n=$(( ${ENDS[$c]} - s ))
    in="-framerate 30 -start_number $s -i build/frames/$v/%05d.jpg -frames:v $n"
    # H.264: a keyframe every 6 frames and no B-frames, so seeking while scrolling is instant
    ffmpeg -loglevel error -y $in -c:v libx264 -preset slow -crf 26 -pix_fmt yuv420p -profile:v high -g 6 -keyint_min 6 -bf 0 -movflags +faststart -an $OUT/ch$c-$v.mp4
    ffmpeg -loglevel error -y $in -c:v libvpx-vp9 -crf 40 -b:v 0 -g 6 -row-mt 1 -deadline good -cpu-used 4 -pix_fmt yuv420p -an $OUT/ch$c-$v.webm
    ffmpeg -loglevel error -y -i build/frames/$v/$(printf %05d $s).jpg -q:v 4 $OUT/poster$c-$v.jpg
    ffmpeg -loglevel error -y -i build/frames/$v/$(printf %05d ${STILLS[$c]}).jpg -q:v 3 $OUT/still$c-$v.jpg
    echo "ch$c $v done"
  done
done
ls -la $OUT

# Phone frame sequence (the site plays this instead of video on portrait screens):
# every 2nd frame (15 fps), 540x960 WebP -> site/media/seq-m/000..539.webp
mkdir -p site/media/seq-m
ffmpeg -hide_banner -loglevel error -y -framerate 30 -i build/frames/mobile/%05d.jpg \
  -vf "select=not(mod(n\,2)),scale=540:960" -fps_mode vfr -start_number 0 \
  -c:v libwebp -quality 58 -compression_level 6 site/media/seq-m/%03d.webp
