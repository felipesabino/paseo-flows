# Assemble prototypes/C-operations.html from c_script.js + c_extra.css (A's base CSS first).
import sys
root='/Users/felipesabino/.paseo/worktrees/2v94nyge/tough-bat/prototypes/'
a=open(root+'A-navigation.html').read(); css=a[a.index('<style>')+7:a.index('</style>')]
x=open(root+'src-c/c_extra.css').read(); s=open(root+'src-c/c_script.js').read()
rev=sys.argv[1] if len(sys.argv)>1 else 'r1'
open(root+'C-operations.html','w').write(f'''<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Paseo Flows · Prototype C {rev} (simulated)</title>
<style>{css}{x}</style>
</head>
<body>
<div id="app"></div>
<script>
{s}</script>
</body>
</html>
''')
