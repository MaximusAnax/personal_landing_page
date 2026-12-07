#!/bin/sh
# NOT IMPLEMENTED. A marked placeholder for the hand-off, on purpose.
#
# The server writes plain files and never pushes anything, because pushing needs a
# credential and the public process must not hold one. This job is meant to run in a
# DIFFERENT account from the server, on a timer or a file watch, and copy:
#
#   data/export/public/    -> the static host the page reads. Copy it as it is: the
#                             files sit inside a folder named by EXPORT_KEY, and that
#                             folder name is what keeps the address unguessable. The
#                             host must not list directories.
#   data/export/private/   -> private backup only (log.json is the full game log)
#
# Never publish data/export/private/.
#
# Which static host, which credential and which account are Abdoul's decisions with the
# Mac mini set-up session. Until this is written, the boards on the site do not update.
echo "publish_export.sh is a placeholder and does nothing yet." >&2
exit 1
