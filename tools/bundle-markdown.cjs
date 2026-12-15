/* 重新生成本地离线资源，不属于日常构建。参数为临时依赖目录。
 * 在空目录安装 @codemirror/view@6.44.3 @codemirror/state@6.7.6 @codemirror/commands@6.11.2
 * @lezer/markdown@1.8.3 esbuild@0.25.12 后执行 node tools/bundle-markdown.cjs <目录>。
 * 实际参与构建的各依赖版本、许可和署名由打包器原样写入成品。 */
'use strict';
const fs = require('node:fs'), path = require('node:path');
const cwd = path.resolve(process.argv[2]);
const esbuild = require(path.join(cwd,'node_modules/esbuild'));
const result = esbuild.buildSync({
    absWorkingDir:cwd,
    stdin:{contents:`
        export {EditorView,Decoration,keymap,WidgetType,placeholder} from '@codemirror/view';
        export {EditorState,StateField,Compartment,Transaction,Prec} from '@codemirror/state';
        export {history,historyKeymap,defaultKeymap,undo,redo} from '@codemirror/commands';
        export {parser,GFM} from '@lezer/markdown';
    `,resolveDir:cwd},
    bundle:true,format:'iife',globalName:'ChronicleCM',minify:true,charset:'utf8',
    target:'chrome90',metafile:true,write:false,legalComments:'inline'
});
const notices=new Map();
for(const source of Object.keys(result.metafile.inputs)){
    if(!source.startsWith('node_modules/'))continue;
    const name=source.match(/^node_modules\/((?:@[^/]+\/)?[^/]+)/)[1];
    if(notices.has(name))continue;
    const pkg=path.join(cwd,'node_modules',name),info=JSON.parse(fs.readFileSync(path.join(pkg,'package.json')));
    const notice=fs.readdirSync(pkg).find(file=>/^licen[cs]e(\.md|\.txt)?$/i.test(file));
    if(!notice)throw new Error('Missing license for '+name);
    notices.set(name,name+' '+info.version+'\n'+fs.readFileSync(path.join(pkg,notice),'utf8'));
}
fs.writeFileSync(path.join(__dirname,'../vendor/codemirror.min.js'),'/*! CodeMirror and Lezer, bundled via tools/bundle-markdown.cjs\n'+[...notices.values()].join('\n').replaceAll('*/','* /')+'*/\n'+result.outputFiles[0].text);
console.log([...notices.keys()]);
