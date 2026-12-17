package com.shu.auth.application.dto;

import com.shu.auth.domain.model.Role;
import java.util.UUID;

public record UserProfile(
        UUID id,
        String publicId,
        String email,
        String displayName,
        String avatarUrl,
        Role role) {
}
