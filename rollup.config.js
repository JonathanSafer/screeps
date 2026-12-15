import commonjs from '@rollup/plugin-commonjs';
import replace from '@rollup/plugin-replace';

const debug = process.env.DEBUG === '1';

export default {
      input: 'built/main.js',
      output: {
              dir: 'dist',
              format: 'cjs',
              exports: 'named'
            },
      plugins: [
        replace({
          preventAssignment: true,
          values: {
            DEBUG: debug ? 'true' : 'false',
          },
        }),
        commonjs({
          ignoreGlobal: false,
          ignore: ["conditional-runtime-dependency"],
        }),
      ]
};