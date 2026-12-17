package com.shu.auth.application.dto;

import java.util.UUID;

public record PublicUserProfile(
        UUID id,
        String publicId,
        String displayName,
        String avatarUrl) {
}
