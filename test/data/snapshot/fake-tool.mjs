// Stand-in for pg_dump: prints a file (--print=<path>) or exits with a code (--exit=<n>) after writing stderr.
import { readFileSync } from 'node:fs';

const args = process.argv.slice(2);
const read = (name) => args.find((a) => a.startsWith(`--${name}=`))?.slice(name.length + 3);

if (read('print')) {
    process.stdout.write(readFileSync(read('print'), 'utf8'));
}

if (read('echo-env')) {
    process.stdout.write(process.env[read('echo-env')] ?? '');
}

if (read('exit')) {
    process.stderr.write(` ${read('stderr') ?? ''} \n`);
    process.exit(Number(read('exit')));
}
