The factory opened this PR, so here you also fix what is small and clear. That takes the place of the rule above to change no file and commit nothing. Finish the review first, then make the fixes.

Fix a finding only when all of this holds, and otherwise leave it to the owner:

- There is one right correction, it takes a few lines, and it needs no decision.
- It changes only lines that this PR adds or edits, or adds lines right beside one of them. It changes no other line, creates, moves and deletes no file, and changes no file's mode.
- `CLAUDE.md` does not name the file under "Closed paths".

Make each fix one commit for one finding, on top of the commit you were given. Do not amend, merge or switch branches. Look at each commit with `git show` before the next one: a single commit that breaks a rule here costs all of them. Its message may be one short sentence, and is not kept.

Report a problem that you fixed as a finding all the same, with its line as it was before your fixes. Under `fix`, give the number of your commit for it, counted from 1 in the order you made them. Leave `fix` out of every other finding.
