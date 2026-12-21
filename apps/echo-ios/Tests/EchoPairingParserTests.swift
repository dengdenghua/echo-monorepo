import XCTest
@testable import EchoIOS

final class EchoPairingParserTests: XCTestCase {
    func testParsesDualRouteJoinUriAndOrdersLanBeforeRemote() {
        let uri = "echo://join?ws=ws%3A%2F%2F192.168.1.50%3A8765&http=http%3A%2F%2F192.168.1.50%3A8000&remote=https%3A%2F%2Fecho-nas.tail123.ts.net&token=tok-xyz&name=Study%20Mac&role=echo-os"
        let profile = EchoPairingParser.parse(joinUri: uri)

        XCTAssertNotNil(profile)
        XCTAssertEqual(profile?.hostName, "Study Mac")
        XCTAssertEqual(profile?.role, "echo-os")
        XCTAssertEqual(profile?.token, "tok-xyz")
        XCTAssertEqual(profile?.lanHttpUrl, "http://192.168.1.50:8000")
        XCTAssertEqual(profile?.remoteHttpsUrl, "https://echo-nas.tail123.ts.net")

        if let profile {
            let candidates = EchoPairingParser.orderedCandidateBaseURLs(for: profile).map(\.absoluteString)
            XCTAssertEqual(candidates, [
                "http://192.168.1.50:8000",
                "https://echo-nas.tail123.ts.net",
            ])
        }
    }

    func testRejectsInsecureRemoteUrl() {
        let uri = "echo://join?http=http%3A%2F%2F192.168.1.50%3A8000&remote=http%3A%2F%2Finsecure.example.com"
        let profile = EchoPairingParser.parse(joinUri: uri)

        XCTAssertNotNil(profile)
        XCTAssertEqual(profile?.remoteHttpsUrl, "")
    }

    func testDecodesVaultManifest() throws {
        let json = """
        {
          "schema": "echo.vault.v1",
          "host_name": "LivingRoom NAS",
          "http_url": "http://10.0.0.12:8000",
          "remote_url": "https://nas.tailnet.ts.net",
          "token": "vault-tok",
          "secret_count": 4
        }
        """.data(using: .utf8)!

        let manifest = try EchoPairingParser.decodeVaultManifest(data: json)
        XCTAssertEqual(manifest.hostName, "LivingRoom NAS")
        XCTAssertEqual(manifest.secretCount, 4)
        XCTAssertEqual(manifest.remoteUrl, "https://nas.tailnet.ts.net")
    }
}
