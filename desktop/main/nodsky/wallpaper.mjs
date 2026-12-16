import { execFile } from 'node:child_process';

const script = String.raw`
ObjC.import('AppKit')
function value(url,key){
 const out=Ref()
 return url.getResourceValueForKeyError(out,key,Ref())?ObjC.unwrap(out[0]):null
}
function run(args){
 const root=$.NSURL.fileURLWithPath(args[0])
 const fm=$.NSFileManager.defaultManager
 const err=Ref()
 const files=fm.contentsOfDirectoryAtURLIncludingPropertiesForKeysOptionsError(root,$.NSArray.array,$.NSDirectoryEnumerationSkipsHiddenFiles,err)
 if(!files || files.isNil())return 'directory:'+Number(err[0].code)
 let image=null,latest=-1,tied=false
 for(let i=0;i<Number(files.count);i++){
   const url=files.objectAtIndex(i)
   if(!/^(jpg|jpeg|png|heic|heif|tif|tiff|webp|bmp|gif|avif)$/i.test(ObjC.unwrap(url.pathExtension)))continue
   if(value(url,$.NSURLIsSymbolicLinkKey)||!value(url,$.NSURLIsRegularFileKey)||!value(url,$.NSURLFileSizeKey))continue
   const date=value(url,$.NSURLAddedToDirectoryDateKey)||value(url,$.NSURLCreationDateKey)
   if(!date)continue
   const time=date.getTime()
   if(time===latest)tied=true
   if(time>latest){latest=time;image=url;tied=false}
 }
 if(!image)return 'empty'
 if(tied)return 'ambiguous'
 const picture=$.NSImage.alloc.initWithContentsOfURL(image)
 if(!picture||picture.isNil()||!picture.valid)return 'invalid'
 const screen=$.NSScreen.screens.firstObject
 if(!screen||screen.isNil())return 'screen'
 const ws=$.NSWorkspace.sharedWorkspace
 function matches(){
   const current=ws.desktopImageURLForScreen(screen)
   return current&&!current.isNil()&&current.URLByResolvingSymlinksInPath.isEqual(image.URLByResolvingSymlinksInPath)
 }
 if(matches())return 'already'
 if(args[1]!=='apply')return 'different'
 if(value(image,$.NSURLIsSymbolicLinkKey)||!value(image,$.NSURLIsRegularFileKey))return 'changed'
 if(!ws.setDesktopImageURLForScreenOptionsError(image,screen,$.NSDictionary.dictionary,err))return 'failed:'+Number(err[0].code)
 for(let n=0;n<8;n++){
   if(matches())return 'verified'
   $.NSThread.sleepForTimeInterval(0.15)
 }
 return 'unverified'
}
`;

export function latestWallpaper(directory, apply, track) {
  return new Promise((resolve, reject) => {
    const child = execFile(
      '/usr/bin/osascript',
      ['-l', 'JavaScript', '-e', script, '--', directory, apply ? 'apply' : 'inspect'],
      { timeout: 12000 },
      (error, stdout) => {
        track(child, false);
        if (error) {
          reject(
            new Error(
              'Wallpaper operation interrupted or failed (' +
                (error.signal || error.code) +
                '). Check the desktop before trying again.',
            ),
          );
          return;
        }
        const state = stdout.trim();
        if (['already', 'verified', 'different'].includes(state)) {
          resolve({ state });
          return;
        }
        const [reason, code] = state.split(':');
        const detail = {
          directory: 'Cannot read Downloads. Check Files and Folders access.',
          empty: 'No completed image found in Downloads.',
          ambiguous: 'Multiple images were added at the same time. Choose one first.',
          invalid: 'The latest downloaded image cannot be decoded by macOS.',
          screen: 'macOS reported no primary display.',
          changed: 'The selected download changed before use.',
          failed: 'macOS rejected the desktop image.',
          unverified:
            'macOS accepted the change but the current wallpaper did not match the selected image.',
        };
        reject(
          new Error(
            (detail[reason] ?? 'Unexpected wallpaper readback.') +
              (code ? ' macOS error ' + code : ''),
          ),
        );
      },
    );
    track(child, true);
  });
}
