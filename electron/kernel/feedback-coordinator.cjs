'use strict';

function registerFeedbackCoordinator({
 guard,
 openDialog,
 nativeImage,
 appVersion,
 createFeedbackClient,
 feedbackImageDimensions,
}) {
 const feedback = createFeedbackClient({
  version: appVersion,
  chooseFiles: async () => {
   const result = await openDialog({
    title: '选择反馈截图',
    properties: ['openFile', 'multiSelections'],
    filters: [{name: '截图', extensions: ['png', 'jpg', 'jpeg']}],
   });
   return result.canceled ? null : result.filePaths;
  },
  encodeImage: async bytes => {
   const dimensions = feedbackImageDimensions(bytes);
   const image = nativeImage.createFromBuffer(bytes);
   if (image.isEmpty()) throw Error('无法读取这张图片');
   const size = image.getSize();
   if (size.width !== dimensions.width || size.height !== dimensions.height) throw Error('图片尺寸无法确认');
   const ratio = Math.min(1, 2560 / size.width, 2560 / size.height);
   const resized = ratio < 1
    ? image.resize({width: Math.round(size.width * ratio), height: Math.round(size.height * ratio)})
    : image;
   return {bytes: resized.toPNG(), preview: resized.resize({width: 160}).toDataURL()};
  },
 });

 guard('feedback-images', context => {
  if (context.surface !== 'main') throw Error('请在完整助手中反馈');
  return feedback.choose();
 }, true);
 guard('feedback-send', (value, context) => {
  if (context.surface !== 'main') throw Error('请在完整助手中反馈');
  return feedback.send(value);
 }, true);
 guard('feedback-clear', context => {
  if (context.surface !== 'main') throw Error('请在完整助手中反馈');
  feedback.clear();
  return true;
 }, true);
 guard('feedback-status', context => {
  if (context.surface !== 'main') throw Error('请在完整助手中反馈');
  return feedback.status();
 }, true);

 return {feedback};
}

module.exports = {registerFeedbackCoordinator};
