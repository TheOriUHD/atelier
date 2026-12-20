The person moved this session to another folder. It now works in {{to}} (it was in {{from}}). From here on the file and command tools work in the new folder, and the system prompt describes it.<!-- if:files --> The files moved with it: what was in the old folder is now in the new one, under the same names ({{files}}), so a path earlier in this conversation is the same path under the new folder.<!-- endif --><!-- if:!files --> Paths earlier in this conversation are in the old folder. Nothing was copied: the files stay where they were.<!-- endif -->
<!-- if:branch -->
It is a git repository on branch {{branch}}, with {{changed}} changed files.
<!-- endif -->
