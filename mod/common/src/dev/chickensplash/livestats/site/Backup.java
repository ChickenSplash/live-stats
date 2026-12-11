package dev.chickensplash.livestats.site;

import com.google.gson.JsonObject;
import com.sun.net.httpserver.HttpExchange;
import java.io.IOException;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.Path;
import java.nio.file.StandardCopyOption;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.sql.SQLException;
import java.util.HexFormat;
import java.util.List;
import java.util.stream.Stream;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import java.util.zip.ZipOutputStream;

/**
 * The copies the mirror takes ({@link Mirror}): the state and both databases as one zip, and the
 * names, icons, skins and sounds as another, only sent again when they've changed. Sign-ins
 * never leave the game's copy.
 */
final class Backup {
    private Backup() {}

    static void sendState(HttpExchange exchange, JsonObject state, History history, ChatLog chat) throws IOException, SQLException {
        Path tmp = Files.createTempDirectory("live-stats-backup");
        try {
            history.copyTo(tmp.resolve("history.db"));
            chat.copyTo(tmp.resolve("chat.db"));
            Files.writeString(tmp.resolve("state.json"), state.toString());
            exchange.getResponseHeaders().set("Content-Type", "application/zip");
            exchange.getResponseHeaders().set("Cache-Control", "no-store");
            exchange.sendResponseHeaders(200, 0);
            try (ZipOutputStream zip = new ZipOutputStream(exchange.getResponseBody())) {
                for (String name : List.of("state.json", "history.db", "chat.db")) add(zip, name, tmp.resolve(name));
            }
        } finally {
            delete(tmp);
        }
    }

    /** What the data folder holds, as a tag that changes when anything in it does. */
    static String tag(Path dir) throws IOException {
        if (dir == null || !Files.isDirectory(dir)) return "\"none\"";
        try (Stream<Path> files = Files.walk(dir)) {
            MessageDigest digest = MessageDigest.getInstance("SHA-1");
            for (Path file : files.filter(Files::isRegularFile).sorted().toList()) {
                String line = dir.relativize(file) + "\t" + Files.size(file) + "\t" + Files.getLastModifiedTime(file).toMillis() + "\n";
                digest.update(line.getBytes(StandardCharsets.UTF_8));
            }
            return "\"" + HexFormat.of().formatHex(digest.digest()) + "\"";
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    static void sendData(HttpExchange exchange, Path dir) throws IOException {
        String tag = tag(dir);
        exchange.getResponseHeaders().set("ETag", tag);
        exchange.getResponseHeaders().set("Cache-Control", "no-cache");
        if (tag.equals(exchange.getRequestHeaders().getFirst("If-None-Match"))) {
            exchange.sendResponseHeaders(304, -1);
            return;
        }
        exchange.getResponseHeaders().set("Content-Type", "application/zip");
        exchange.sendResponseHeaders(200, 0);
        try (ZipOutputStream zip = new ZipOutputStream(exchange.getResponseBody())) {
            if (dir == null || !Files.isDirectory(dir)) return;
            try (Stream<Path> files = Files.walk(dir)) {
                for (Path file : files.filter(Files::isRegularFile).sorted().toList()) {
                    String name = dir.relativize(file).toString().replace('\\', '/');
                    if (name.endsWith(".tmp")) continue;
                    add(zip, name, file);
                }
            }
        }
    }

    private static void add(ZipOutputStream zip, String name, Path file) throws IOException {
        ZipEntry entry = new ZipEntry(name);
        entry.setLastModifiedTime(Files.getLastModifiedTime(file));
        zip.putNextEntry(entry);
        Files.copy(file, zip);
        zip.closeEntry();
    }

    /** Unpacks a zip into a folder, refusing any entry that would land outside it. */
    static void unzip(InputStream in, Path dir) throws IOException {
        Files.createDirectories(dir);
        Path base = dir.toAbsolutePath().normalize();
        try (ZipInputStream zip = new ZipInputStream(in)) {
            for (ZipEntry entry; (entry = zip.getNextEntry()) != null; ) {
                Path file = base.resolve(entry.getName()).normalize();
                if (!file.startsWith(base) || file.equals(base)) throw new IOException("Unsafe entry " + entry.getName());
                if (entry.isDirectory()) {
                    Files.createDirectories(file);
                    continue;
                }
                Files.createDirectories(file.getParent());
                Files.copy(zip, file, StandardCopyOption.REPLACE_EXISTING);
                if (entry.getLastModifiedTime() != null) Files.setLastModifiedTime(file, entry.getLastModifiedTime());
            }
        }
    }

    static void delete(Path dir) {
        if (dir == null || !Files.exists(dir)) return;
        try (Stream<Path> files = Files.walk(dir)) {
            for (Path file : files.sorted(java.util.Comparator.reverseOrder()).toList()) Files.deleteIfExists(file);
        } catch (IOException e) {
            Site.LOG.warn("Could not delete {}: {}", dir, e.toString());
        }
    }
}
