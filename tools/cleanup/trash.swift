import Foundation

// Foundation uses the system Trash and returns its real destination, including
// collision renames. Each result is emitted immediately for Raybin's move journal.
struct Item: Decodable {
    let id: String
    let path: String
    let destination: String?
    let ino: UInt64?
    let size: UInt64?
    let mtimeMs: Double?
}
struct Request: Decodable {
    let action: String
    let root: String
    let items: [Item]
}

let data = FileHandle.standardInput.readDataToEndOfFile()
let request = try JSONDecoder().decode(Request.self, from: data)
let manager = FileManager.default
let root = URL(fileURLWithPath: request.root).standardizedFileURL.path
for item in request.items {
    do {
        let url = URL(fileURLWithPath: item.path)
        var destination: String
        if request.action == "trash" {
            let parent = url.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL.path
            guard parent == root || parent.hasPrefix(root + "/") else { throw NSError(domain: "Folder changed", code: 1) }
            let attrs = try manager.attributesOfItem(atPath: item.path)
            guard attrs[.type] as? FileAttributeType == .typeRegular,
                  (attrs[.systemFileNumber] as? NSNumber)?.uint64Value == item.ino,
                  (attrs[.size] as? NSNumber)?.uint64Value == item.size,
                  abs(((attrs[.modificationDate] as? Date)?.timeIntervalSince1970 ?? 0) * 1000 - (item.mtimeMs ?? 0)) < 1
            else { throw NSError(domain: "Image changed since review", code: 1) }
            var result: NSURL?
            try manager.trashItem(at: url, resultingItemURL: &result)
            destination = result?.path ?? ""
        } else if request.action == "restore", let target = item.destination {
            let targetURL = URL(fileURLWithPath: target)
            let parent = targetURL.deletingLastPathComponent().resolvingSymlinksInPath().standardizedFileURL.path
            let attrs = try manager.attributesOfItem(atPath: item.path)
            guard parent == root || parent.hasPrefix(root + "/"),
                  attrs[.type] as? FileAttributeType == .typeRegular,
                  !manager.fileExists(atPath: target)
            else { throw NSError(domain: "Original destination is occupied or changed", code: 1) }
            try manager.moveItem(at: url, to: targetURL)
            destination = target
        } else { throw NSError(domain: "Unknown move request", code: 1) }
        let result: [String: Any] = ["id": item.id, "destination": destination]
        let encoded = try JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
        FileHandle.standardOutput.write(encoded + Data([10]))
    } catch {
        let result: [String: Any] = ["id": item.id, "error": error.localizedDescription]
        let encoded = try! JSONSerialization.data(withJSONObject: result, options: [.sortedKeys])
        FileHandle.standardOutput.write(encoded + Data([10]))
    }
}
