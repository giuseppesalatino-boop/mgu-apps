#!/bin/sh
# The tests' streams (ffmpeg, openssl): sh tests/media.sh <folder>
set -e
mkdir -p "$1"; cd "$1"; mkdir -p ts hi fmux aes vo ao raw
E="-c:v libx264 -preset ultrafast -bf 2 -g 50 -keyint_min 50 -sc_threshold 0 -pix_fmt yuv420p -c:a aac -b:a 96k -ac 2 -f hls -hls_time 4 -hls_list_size 0"
gen() { s=$1; shift; ffmpeg -v error -y -f lavfi -i "testsrc2=s=$s:r=25:d=24" -f lavfi -i "sine=f=440:r=48000:d=24" "$@"; }
gen 640x360 $E ts/i.m3u8
gen 1280x720 $E hi/i.m3u8
gen 640x360 $E -hls_segment_type fmp4 fmux/i.m3u8
openssl rand 16 > aes/k.key; printf 'k.key\naes/k.key\n' > ki
gen 640x360 $E -hls_key_info_file ki aes/i.m3u8
(cd vo && ffmpeg -v error -y -i ../fmux/i.m3u8 -map 0:v -c copy -f hls -hls_time 4 -hls_list_size 0 -hls_segment_type fmp4 i.m3u8)
(cd ao && ffmpeg -v error -y -i ../fmux/i.m3u8 -map 0:a -c copy -f hls -hls_time 4 -hls_list_size 0 -hls_segment_type fmp4 i.m3u8)
ffmpeg -v error -y -i ts/i.m3u8 -c copy -f mpegts raw/r.ts
