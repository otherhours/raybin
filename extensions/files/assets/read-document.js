// osascript -l JavaScript. PDFKit extracts embedded text and Vision reads images.
ObjC.import("Foundation");
ObjC.import("AppKit");
ObjC.import("PDFKit");
ObjC.import("Vision");

function recognize(handler) {
  const request = $.VNRecognizeTextRequest.alloc.init;
  const error = Ref();
  if (!handler.performRequestsError($.NSArray.arrayWithObject(request), error))
    throw new Error("Vision OCR is unavailable.");
  const lines = [];
  const observations = request.results;
  for (let i = 0; i < observations.count; i++) {
    const candidates = observations.objectAtIndex(i).topCandidates(1);
    if (candidates.count)
      lines.push(ObjC.unwrap(candidates.firstObject.string));
  }
  return lines.join(" ");
}

function run(argv) {
  const url = $.NSURL.fileURLWithPath(argv[0]);
  const limit = Number(argv[1]);
  if (!argv[0].endsWith(".pdf")) {
    return recognize(
      $.VNImageRequestHandler.alloc.initWithURLOptions(url, $({})),
    ).slice(0, limit);
  }
  const document = $.PDFDocument.alloc.initWithURL(url);
  if (!document || document.isLocked) return "";
  let output = "";
  for (
    let i = 0;
    i < Math.min(3, document.pageCount) && output.length < limit;
    i++
  ) {
    const page = document.pageAtIndex(i);
    let text = ObjC.unwrap(page.string) || "";
    if (!text.trim()) {
      const image = page.thumbnailOfSizeForBox($.NSMakeSize(1400, 1800), 0);
      text = recognize(
        $.VNImageRequestHandler.alloc.initWithDataOptions(
          image.TIFFRepresentation,
          $({}),
        ),
      );
    }
    output += text + "\n";
  }
  return output.trim().slice(0, limit);
}
