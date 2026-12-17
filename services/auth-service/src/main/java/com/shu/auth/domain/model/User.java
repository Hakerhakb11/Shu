package com.shu.auth.domain.model;

import java.util.UUID;

public record User(
        UUID id,
        String email,
        String passwordHash,
        Role role,
        String displayName,
        String publicId,
        String avatarUrl) {

    public User(UUID id, String email, String passwordHash, Role role) {
        this(id, email, passwordHash, role, defaultDisplayName(email), defaultPublicId(id), null);
    }

    public static String defaultPublicId(UUID id) {
        return "id-" + id.toString().replace("-", "").substring(0, 8);
    }

    public static String defaultDisplayName(String email) {
        if (email == null || email.isBlank()) {
            return "Читатель";
        }
        int at = email.indexOf('@');
        String local = (at > 0 ? email.substring(0, at) : email).trim();
        if (local.isEmpty()) {
            return "Читатель";
        }
        return local.length() > 100 ? local.substring(0, 100) : local;
    }
}
