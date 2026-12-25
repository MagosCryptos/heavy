#!/bin/sh
# Makes the font files in src/lib/styles/fonts/ from OpenMono's release
# (https://github.com/anomalyco/openmono/releases, OpenMonoAll.zip): each is
# one style, cut down to Latin text and the symbols the app writes (220 KB
# becomes 20 KB), without the code ligatures, so a figure or an address is
# shown as written.
#
# usage: scripts/subset-fonts.sh <dir of the release's .woff2 files>
# needs: pyftsubset (pip install fonttools brotli)
set -eu
from="$1"
to="$(dirname "$0")/../src/lib/styles/fonts"
for style in OpenMono-Condensed OpenMono-CondensedMedium OpenMono-CondensedSemiBold \
	OpenMono-CondensedBold OpenMonoKinky-SemiBold OpenMonoKinky-Bold; do
	# Latin, Latin-1, Latin Extended-A; punctuation; euro and bitcoin signs;
	# arrows; the maths signs, triangles and dot the app writes
	pyftsubset "$from/$style.woff2" --output-file="$to/$style.woff2" --flavor=woff2 \
		--unicodes="U+0020-007E,U+00A0-017F,U+2010-2027,U+2030-203A,U+2044,U+20AC,U+20BF,U+2190-2199,U+2212,U+2248,U+2260,U+2264,U+2265,U+221E,U+25B2,U+25BC,U+25CF" \
		--layout-features="ccmp,locl,lnum,frac,numr,dnom,zero,mark,mkmk" --no-hinting --desubroutinize
done
