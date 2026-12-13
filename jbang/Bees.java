///usr/bin/env jbang "$0" "$@" ; exit $?
//JAVA 11+

// AgentBees launcher for JBang:  jbang app install bees@agentbees/bees
//
// On first run it downloads the standalone bees binary for this platform from the GitHub release, checks it
// against the release's SHA256SUMS, and keeps it in ~/.agentbees/bin. Every run then starts that binary with
// your arguments. The hooks `bees init` writes call ~/.agentbees/bin/bees directly, so your coding tools run
// the native binary without starting Java, and the hooks keep working when you upgrade.
//
// Part of https://github.com/agentbees/bees (MIT). The downloaded binary includes the enterprise/ code under the
// AgentBees Enterprise License; see LICENSE in that repository.

import java.io.IOException;
import java.io.InputStream;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

public class Bees {
    // Updated with every release (a test checks it matches package.json).
    static final String VERSION = "0.1.8";

    public static void main(String[] args) throws Exception {
        try {
            System.exit(run(args));
        } catch (Failure f) {
            System.err.println("AgentBees: " + f.getMessage());
            System.exit(1);
        }
    }

    static int run(String[] args) throws Exception {
        String platform = platform();
        boolean windows = platform.startsWith("windows");
        String exe = windows ? "bees.exe" : "bees";

        Path home = Path.of(System.getProperty("user.home"), ".agentbees", "bin");
        Path versioned = home.resolve("versions").resolve(VERSION).resolve(exe);
        if (!Files.isRegularFile(versioned)) download(platform, windows, versioned);

        Path stable = home.resolve(exe);
        pointStable(stable, versioned, windows);
        Path launcher = Files.isRegularFile(stable) ? stable : versioned;

        List<String> cmd = new ArrayList<>();
        cmd.add(launcher.toString());
        for (String a : args) cmd.add(a);
        ProcessBuilder pb = new ProcessBuilder(cmd).inheritIO();
        pb.environment().put("BEES_LAUNCHER", launcher.toAbsolutePath().toString());
        return pb.start().waitFor();
    }

    static String platform() {
        String os = System.getProperty("os.name", "").toLowerCase(Locale.ROOT);
        String arch = System.getProperty("os.arch", "").toLowerCase(Locale.ROOT);
        String o = os.contains("mac") || os.contains("darwin") ? "darwin"
                : os.contains("win") ? "windows"
                : os.contains("linux") ? "linux" : null;
        String a = arch.equals("aarch64") || arch.equals("arm64") ? "arm64"
                : arch.equals("amd64") || arch.equals("x86_64") ? "x64" : null;
        String p = o == null || a == null ? null : o + "-" + a;
        if (p == null || p.equals("windows-arm64")) {
            fail("AgentBees has no standalone binary for " + os + " " + arch
                    + ". Install it with npm instead: npm install -g @agentbees-cli/bees");
        }
        return p;
    }

    static void download(String platform, boolean windows, Path target) throws Exception {
        String asset = "bees-" + platform + (windows ? ".exe" : "");
        String base = System.getenv("BEES_DOWNLOAD_BASE");
        if (base == null || base.isBlank()) {
            base = "https://github.com/agentbees/bees/releases/download/v" + VERSION;
        }
        base = base.replaceAll("/+$", "");
        System.err.println("AgentBees: downloading bees " + VERSION + " for " + platform + " (first run only)...");

        HttpClient http = HttpClient.newBuilder()
                .followRedirects(HttpClient.Redirect.NORMAL)
                .connectTimeout(Duration.ofSeconds(30))
                .build();
        String sums = new String(get(http, base + "/SHA256SUMS"), "UTF-8");
        String expected = null;
        for (String line : sums.split("\\R")) {
            String[] parts = line.trim().split("\\s+\\*?");
            if (parts.length == 2 && parts[1].equals(asset)) expected = parts[0].toLowerCase(Locale.ROOT);
        }
        if (expected == null) fail("SHA256SUMS in the release has no entry for " + asset + ".");

        Files.createDirectories(target.getParent());
        Path tmp = Files.createTempFile(target.getParent(), asset, ".part");
        try {
            MessageDigest sha = MessageDigest.getInstance("SHA-256");
            HttpResponse<InputStream> res = http.send(
                    HttpRequest.newBuilder(URI.create(base + "/" + asset)).timeout(Duration.ofMinutes(10)).build(),
                    HttpResponse.BodyHandlers.ofInputStream());
            if (res.statusCode() != 200) fail("Download failed: HTTP " + res.statusCode() + " for " + asset + ".");
            try (InputStream in = res.body(); var out = Files.newOutputStream(tmp)) {
                byte[] buf = new byte[1 << 16];
                for (int n; (n = in.read(buf)) > 0; ) {
                    sha.update(buf, 0, n);
                    out.write(buf, 0, n);
                }
            }
            String actual = hex(sha.digest());
            if (!actual.equals(expected)) {
                fail("Checksum mismatch for " + asset + ": expected " + expected + ", got " + actual + ".");
            }
            if (!windows) tmp.toFile().setExecutable(true, false);
            Files.move(tmp, target, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } finally {
            Files.deleteIfExists(tmp);
        }
    }

    // ~/.agentbees/bin/bees always points at the version this launcher runs, so hooks never name a version folder.
    static void pointStable(Path stable, Path versioned, boolean windows) {
        try {
            if (windows) {
                if (Files.isRegularFile(stable) && Files.size(stable) == Files.size(versioned)
                        && Files.getLastModifiedTime(stable).equals(Files.getLastModifiedTime(versioned))) return;
                Files.copy(versioned, stable, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.COPY_ATTRIBUTES);
                return;
            }
            Path rel = stable.getParent().relativize(versioned);
            if (Files.isSymbolicLink(stable) && Files.readSymbolicLink(stable).equals(rel)) return;
            Path tmp = stable.resolveSibling(".bees-link-" + ProcessHandle.current().pid());
            Files.deleteIfExists(tmp);
            Files.createSymbolicLink(tmp, rel);
            Files.move(tmp, stable, StandardCopyOption.REPLACE_EXISTING, StandardCopyOption.ATOMIC_MOVE);
        } catch (IOException e) {
            // Not fatal (for example, the old copy is in use on Windows): run the versioned binary this time.
        }
    }

    static byte[] get(HttpClient http, String url) throws Exception {
        HttpResponse<byte[]> res = http.send(
                HttpRequest.newBuilder(URI.create(url)).timeout(Duration.ofMinutes(2)).build(),
                HttpResponse.BodyHandlers.ofByteArray());
        if (res.statusCode() != 200) fail("Download failed: HTTP " + res.statusCode() + " for " + url + ".");
        return res.body();
    }

    static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format("%02x", x));
        return s.toString();
    }

    static class Failure extends RuntimeException {
        Failure(String message) {
            super(message);
        }
    }

    static void fail(String message) {
        throw new Failure(message);
    }
}
