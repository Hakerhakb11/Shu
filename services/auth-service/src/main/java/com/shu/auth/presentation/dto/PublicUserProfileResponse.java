package com.shu.auth.presentation.dto;

import java.util.UUID;

public record PublicUserProfileResponse(
        UUID id,
        String publicId,
        String displayName,
        String avatarUrl) {
}
