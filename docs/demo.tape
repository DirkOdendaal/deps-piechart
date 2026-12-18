# Records docs/demo.gif and docs/screenshot.png. From the repo root, after `npm run build`:
#   vhs docs/demo.tape

Output docs/demo.gif

Set Shell "powershell"
Set FontSize 18
Set Width 1200
Set Height 600
Set Padding 20
Set Theme "Builtin Dark"
Set TypingSpeed 60ms

# Make `deps-piechart` run the local build, and start from a clean screen.
Hide
Type "function deps-piechart { node dist/cli.js @args }; Clear-Host"
Enter
Sleep 1s
Show

Type "deps-piechart"
Sleep 500ms
Enter
Sleep 2.5s

# Move down the list; each selected slice grows outward.
Down
Sleep 900ms
Down
Sleep 1.2s
Screenshot docs/screenshot.png

# Open "shared" and walk through the shared packages.
Enter
Sleep 2s
Down
Sleep 900ms
Down
Sleep 1.2s

# Back out, then open the largest dependency.
Left
Sleep 1.2s
Up@400ms 2
Sleep 1s
Enter
Sleep 2s
Down
Sleep 900ms
Down
Sleep 1.2s
Escape
Sleep 1.5s

Type "q"
Sleep 500ms
